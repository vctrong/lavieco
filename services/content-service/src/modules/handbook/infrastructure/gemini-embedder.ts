import { z } from "zod";

import { HANDBOOK_RAG } from "@lavieco/shared/content";

import type { EmbedDocument, Embedder } from "../application/ports/handbook-rag.ports";

const API = "https://generativelanguage.googleapis.com/v1beta";

/** A question waits at most this long: web gives the whole search 1.5 s. */
const QUERY_TIMEOUT_MS = 1_000;
const DOCUMENTS_TIMEOUT_MS = 30_000;

const responseSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()) })),
});

export class EmbeddingError extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? "embedding failed" : `embedding failed with HTTP ${status}`);
    this.name = "EmbeddingError";
  }
}

type Fetch = typeof fetch;

/**
 * Gemini embeddings (ADR-0031) through `batchEmbedContents`, without the AI SDK: one
 * plain HTTP call, the key in a header. `gemini-embedding-2` takes no `taskType`; the
 * task is written in the text ("task: search result | query: …" for questions,
 * "title: … | text: …" for passages). `gemini-embedding-001` still takes `taskType`.
 * The vector size is fixed (HANDBOOK_RAG.dimensions); Gemini 2 renormalises it.
 */
export class GeminiEmbedder implements Embedder {
  constructor(
    private readonly apiKey: string,
    readonly model: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  private get usesTaskType() {
    return this.model.startsWith("gemini-embedding-001");
  }

  async embedDocuments(documents: readonly EmbedDocument[]): Promise<number[][]> {
    if (documents.length === 0) return [];
    return this.call(
      documents.map((document) =>
        this.usesTaskType
          ? {
              text: document.text,
              taskType: "RETRIEVAL_DOCUMENT",
              title: document.title || undefined,
            }
          : { text: `title: ${document.title || "none"} | text: ${document.text}` },
      ),
      DOCUMENTS_TIMEOUT_MS,
    );
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.call(
      [
        this.usesTaskType
          ? { text, taskType: "RETRIEVAL_QUERY" }
          : { text: `task: search result | query: ${text}` },
      ],
      QUERY_TIMEOUT_MS,
    );
    if (!vector) throw new EmbeddingError(null);
    return vector;
  }

  private async call(
    items: { text: string; taskType?: string; title?: string }[],
    timeoutMs: number,
  ): Promise<number[][]> {
    const name = `models/${this.model}`;
    let response: Response;
    try {
      response = await this.fetchImpl(`${API}/${name}:batchEmbedContents`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          requests: items.map((item) => ({
            model: name,
            content: { parts: [{ text: item.text }] },
            outputDimensionality: HANDBOOK_RAG.dimensions,
            ...(item.taskType ? { taskType: item.taskType } : {}),
            ...(item.title ? { title: item.title } : {}),
          })),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new EmbeddingError(null);
    }
    if (!response.ok) throw new EmbeddingError(response.status);
    const parsed = responseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success || parsed.data.embeddings.length !== items.length) {
      throw new EmbeddingError(null);
    }
    const vectors = parsed.data.embeddings.map((embedding) => embedding.values);
    if (vectors.some((vector) => vector.length !== HANDBOOK_RAG.dimensions)) {
      throw new EmbeddingError(null);
    }
    return vectors;
  }
}
