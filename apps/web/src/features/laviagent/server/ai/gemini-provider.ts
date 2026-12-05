import "server-only";

import { createGoogle, type GoogleLanguageModelOptions } from "@ai-sdk/google";
import {
  APICallError,
  generateText,
  Output,
  smoothStream,
  streamText,
  toUIMessageStream,
  type ModelMessage,
} from "ai";
import { z } from "zod";

import {
  ANALYZE_PRIMARY_DEADLINE_MS,
  CHAT_PRIMARY_FIRST_CHUNK_MS,
  CHAT_SMOOTH_DELAY_MS,
} from "../../constants/config";
import { HAZARD_KINDS, detectedMaterialSchema } from "../../schemas";
import type { AgentMessageMetadata, ClassifyResult } from "../../types";
import { logModelSwitch, logProviderError } from "../log";
import { CLASSIFY_PROMPT } from "../prompts/classify-prompt";
import type {
  AIProvider,
  CallOptions,
  ChatModelRequest,
  ChatTurn,
  ImageInput,
} from "./ai-provider";
import { callWithFallback, rootCause, streamWithFallback } from "./model-fallback";

/** Flat on purpose: the simplest JSON schema is the most reliable with structured output. */
const modelAnswerSchema = z.object({
  material: detectedMaterialSchema,
  shape: z.string(),
  condition: z.string(),
  confidence: z.number(),
  hazardous: z.boolean(),
  hazardKind: z.enum(HAZARD_KINDS),
  sharpEdges: z.boolean(),
});

/**
 * Gemini counts thinking tokens in the output budget: the cap must leave room for a
 * short answer after the thinking, or the answer comes back empty.
 */
const CHAT_MAX_OUTPUT_TOKENS = 2_048;

export type GeminiThinking = "off" | "minimal" | "low" | "medium" | "high";

/** Gemini 2.5 takes a token budget; later generations a level ("off" → their lowest). */
const THINKING_BUDGET_25: Record<GeminiThinking, number> = {
  off: 0,
  minimal: 0,
  low: 512,
  medium: 2_048,
  high: 8_192,
};
const THINKING_LEVEL: Record<GeminiThinking, "minimal" | "low" | "medium" | "high"> = {
  off: "minimal",
  minimal: "minimal",
  low: "low",
  medium: "medium",
  high: "high",
};
const clip = (value: string, max: number) => value.trim().slice(0, max);

/**
 * What the browser receives when the model fails mid-stream: the same JSON shape as the
 * route's own errors, so the client maps both to one friendly message (chatFailureOf).
 */
export const STREAM_ERROR_TEXT = JSON.stringify({ status: "error", reason: "unavailable" });

/** Tells the client an answer hit the output cap, so it can say so (docs/07 §3). */
const truncatedMetadata = ({ part }: { part: { type: string } }) =>
  part.type === "finish" && "finishReason" in part && part.finishReason === "length"
    ? ({ truncated: true } satisfies AgentMessageMetadata)
    : undefined;

/** Google Gemini through the AI SDK. Key and models come from env (docs/06), never the client. */
export class GeminiProvider implements AIProvider {
  readonly id = "gemini";
  private readonly google;
  /**
   * Models that answered HTTP 400 to `minimal` thinking (gemini-3.8-flash does, docs/07
   * §7): classification then uses GEMINI_THINKING for them, for this process.
   */
  private readonly minimalRefused = new Set<string>();

  constructor(
    apiKey: string,
    readonly model: string,
    private readonly thinking: GeminiThinking,
    private readonly fallbackModel: string | null = null,
  ) {
    this.google = createGoogle({ apiKey });
  }

  /** Thoughts are never sent back to us; the level depends on the model generation. */
  private providerOptions(
    model: string,
    thinking: GeminiThinking,
  ): { google: GoogleLanguageModelOptions } {
    const thinkingConfig = model.startsWith("gemini-2.5")
      ? { thinkingBudget: THINKING_BUDGET_25[thinking], includeThoughts: false }
      : { thinkingLevel: THINKING_LEVEL[thinking], includeThoughts: false };
    return { google: { thinkingConfig } };
  }

  async classifyImage(image: ImageInput, options: CallOptions): Promise<ClassifyResult> {
    const output = await callWithFallback({
      primary: { model: this.model, run: (signal) => this.classifyWith(this.model, image, signal) },
      fallback: this.fallbackModel
        ? {
            model: this.fallbackModel,
            run: (signal) => this.classifyWith(this.fallbackModel ?? this.model, image, signal),
          }
        : null,
      deadlineMs: ANALYZE_PRIMARY_DEADLINE_MS,
      signal: options.signal,
      onModel: options.onModel,
      onSwitch: (reason) => logModelSwitch("analyze", this, this.fallbackModel ?? "", reason),
    });
    return {
      material: output.material,
      shape: clip(output.shape, 120),
      condition: clip(output.condition, 120),
      confidence: Math.min(1, Math.max(0, output.confidence)),
      safetyFlags: {
        hazardous: output.hazardous,
        hazardKind: output.hazardous ? output.hazardKind : "none",
        sharpEdges: output.sharpEdges,
      },
    };
  }

  /**
   * Classification is a short structured answer: `minimal` thinking is enough and the
   * fastest. A model that refuses it (HTTP 400) is asked again once with GEMINI_THINKING.
   */
  private async classifyWith(model: string, image: ImageInput, signal: AbortSignal) {
    const minimal = !this.minimalRefused.has(model) && this.thinking !== "minimal";
    try {
      return await this.classifyOnce(model, minimal ? "minimal" : this.thinking, image, signal);
    } catch (error) {
      const cause = rootCause(error);
      if (!minimal || !APICallError.isInstance(cause) || cause.statusCode !== 400) throw error;
      this.minimalRefused.add(model);
      return this.classifyOnce(model, this.thinking, image, signal);
    }
  }

  private async classifyOnce(
    model: string,
    thinking: GeminiThinking,
    image: ImageInput,
    signal: AbortSignal,
  ) {
    const { output } = await generateText({
      model: this.google(model),
      instructions: CLASSIFY_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            { type: "file", data: image.bytes, mediaType: image.mediaType },
            { type: "text", text: "Phân loại món đồ trong ảnh." },
          ],
        },
      ],
      output: Output.object({ schema: modelAnswerSchema }),
      temperature: 0,
      maxRetries: 0,
      abortSignal: signal,
      providerOptions: this.providerOptions(model, thinking),
    });
    return output;
  }

  chatStream(request: ChatModelRequest, options: CallOptions) {
    // With a fallback model, the first one gets no SDK retry: the second model is faster
    // than waiting for a backoff on an overloaded one.
    const attempt = (model: string, maxRetries: number) => ({
      model,
      start: (signal: AbortSignal) =>
        streamText({
          model: this.google(model),
          instructions: request.instructions,
          messages: request.turns.map(toModelMessage),
          temperature: 0.6,
          maxOutputTokens: CHAT_MAX_OUTPUT_TOKENS,
          maxRetries,
          abortSignal: signal,
          providerOptions: this.providerOptions(model, this.thinking),
          // Word by word: Gemini sends large irregular chunks, this makes the text flow.
          experimental_transform: smoothStream({
            chunking: "word",
            delayInMs: CHAT_SMOOTH_DELAY_MS,
          }),
          onFinish: ({ totalUsage }) =>
            options.onUsage?.({ cachedInputTokens: totalUsage.inputTokenDetails.cacheReadTokens }),
        }).stream,
    });
    const stream = streamWithFallback({
      primary: attempt(this.model, this.fallbackModel ? 0 : 1),
      fallback: this.fallbackModel ? attempt(this.fallbackModel, 0) : null,
      deadlineMs: CHAT_PRIMARY_FIRST_CHUNK_MS,
      signal: options.signal,
      onModel: options.onModel,
      onSwitch: (reason) => logModelSwitch("chat", this, this.fallbackModel ?? "", reason),
    });
    // Errors after the response started (a retired model's 404, quota, network) become an
    // `error` chunk: logged here with their status, sent to the browser without details.
    return toUIMessageStream({
      stream,
      messageMetadata: truncatedMetadata,
      onError: (error) => {
        logProviderError("chat", this, error);
        return STREAM_ERROR_TEXT;
      },
    });
  }
}

function toModelMessage(turn: ChatTurn): ModelMessage {
  if (turn.role === "assistant") return { role: "assistant", content: turn.text };
  return {
    role: "user",
    content: [
      ...(turn.image
        ? [{ type: "file" as const, data: turn.image.bytes, mediaType: turn.image.mediaType }]
        : []),
      { type: "text" as const, text: turn.text || "Bạn xem giúp mình món đồ trong ảnh nhé." },
    ],
  };
}
