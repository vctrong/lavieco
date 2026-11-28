import { APICallError, type TextStreamPart, type ToolSet } from "ai";

/**
 * A second model when the first one cannot answer (docs/07 §3, GEMINI_FALLBACK_MODEL).
 * Pure stream/promise plumbing, no SDK call: the provider passes the attempts in, so
 * the switching rules are unit-tested without the network.
 */

/** Abort reason set when the first model is too slow and the second one gets the turn. */
export const PRIMARY_DEADLINE = "primary_deadline";

/** The AI SDK wraps the last HTTP failure in a RetryError after its retries. */
export function rootCause(error: unknown): unknown {
  if (error && typeof error === "object" && "lastError" in error) return error.lastError;
  return error;
}

export function statusCodeOf(error: unknown): number | undefined {
  const cause = rootCause(error);
  return APICallError.isInstance(cause) ? cause.statusCode : undefined;
}

/**
 * Worth another model: quota (429) and the provider's own failures (5xx). Not a 400
 * (our request) nor a 404 (a retired model name): the second try would fail the same way.
 */
export function isRetryableModelError(error: unknown): boolean {
  if (error === PRIMARY_DEADLINE) return true;
  const status = statusCodeOf(error);
  return status !== undefined && (status === 429 || status >= 500);
}

export type SwitchReason = { statusCode?: number; reason: "deadline" | "provider_error" };

type Part = TextStreamPart<ToolSet>;

export type StreamAttempt = {
  model: string;
  start: (signal: AbortSignal) => ReadableStream<Part>;
};

type StreamFallbackOptions = {
  primary: StreamAttempt;
  fallback: StreamAttempt | null;
  /** The first model must produce a word within this time, or the second one answers. */
  deadlineMs: number;
  signal: AbortSignal;
  onModel?: (model: string, isFallback: boolean) => void;
  onSwitch?: (reason: SwitchReason) => void;
};

/**
 * The first model's stream, unless it fails (429/5xx) or stays silent past the deadline
 * BEFORE its first word: then its parts are dropped and the second model answers from
 * the start. After the first word nothing switches, the visitor already reads an answer.
 */
export function streamWithFallback(options: StreamFallbackOptions): ReadableStream<Part> {
  const { primary, fallback, signal } = options;
  if (!fallback) {
    options.onModel?.(primary.model, false);
    return primary.start(signal);
  }

  const primaryControl = new AbortController();
  let reader: ReadableStreamDefaultReader<Part> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const pump = async (controller: ReadableStreamDefaultController<Part>) => {
    timer = setTimeout(() => primaryControl.abort(PRIMARY_DEADLINE), options.deadlineMs);
    reader = primary.start(AbortSignal.any([signal, primaryControl.signal])).getReader();
    const held: Part[] = [];
    let sawText = false;
    let failure: unknown = null;

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (sawText) {
        controller.enqueue(value);
        continue;
      }
      if (value.type === "text-delta") {
        sawText = true;
        clearTimeout(timer);
        options.onModel?.(primary.model, false);
        for (const part of held) controller.enqueue(part);
        controller.enqueue(value);
        continue;
      }
      const deadlineHit = primaryControl.signal.aborted && !signal.aborted;
      if (deadlineHit && (value.type === "abort" || value.type === "error")) {
        failure = PRIMARY_DEADLINE;
        break;
      }
      if (value.type === "error" && !signal.aborted && isRetryableModelError(value.error)) {
        failure = value.error;
        break;
      }
      held.push(value);
    }
    clearTimeout(timer);
    // Some streams just close when aborted, without an abort or error part.
    if (failure === null && !sawText && primaryControl.signal.aborted && !signal.aborted) {
      failure = PRIMARY_DEADLINE;
    }

    if (failure === null) {
      // Ended without a word (empty, a 400/404, the visitor's stop): pass it on as it is.
      if (!sawText) options.onModel?.(primary.model, false);
      for (const part of held) controller.enqueue(part);
      controller.close();
      return;
    }

    await reader.cancel().catch(() => undefined);
    options.onSwitch?.(
      failure === PRIMARY_DEADLINE
        ? { reason: "deadline" }
        : { reason: "provider_error", statusCode: statusCodeOf(failure) },
    );
    options.onModel?.(fallback.model, true);
    reader = fallback.start(signal).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      controller.enqueue(value);
    }
    controller.close();
  };

  return new ReadableStream<Part>({
    start(controller) {
      pump(controller).catch((error: unknown) => controller.error(error));
    },
    async cancel(reason) {
      clearTimeout(timer);
      await reader?.cancel(reason).catch(() => undefined);
    },
  });
}

export type CallAttempt<T> = { model: string; run: (signal: AbortSignal) => Promise<T> };

type CallFallbackOptions<T> = {
  primary: CallAttempt<T>;
  fallback: CallAttempt<T> | null;
  deadlineMs: number;
  signal: AbortSignal;
  onModel?: (model: string, isFallback: boolean) => void;
  onSwitch?: (reason: SwitchReason) => void;
};

/** One call (photo classification): the second model once when the first fails or is slow. */
export async function callWithFallback<T>(options: CallFallbackOptions<T>): Promise<T> {
  const { primary, fallback, signal } = options;
  if (!fallback) {
    const result = await primary.run(signal);
    options.onModel?.(primary.model, false);
    return result;
  }
  const primaryControl = new AbortController();
  const timer = setTimeout(() => primaryControl.abort(PRIMARY_DEADLINE), options.deadlineMs);
  try {
    const result = await primary.run(AbortSignal.any([signal, primaryControl.signal]));
    options.onModel?.(primary.model, false);
    return result;
  } catch (error) {
    if (signal.aborted) throw error;
    const deadlineHit = primaryControl.signal.aborted;
    if (!deadlineHit && !isRetryableModelError(error)) throw error;
    options.onSwitch?.(
      deadlineHit
        ? { reason: "deadline" }
        : { reason: "provider_error", statusCode: statusCodeOf(error) },
    );
    const result = await fallback.run(signal);
    options.onModel?.(fallback.model, true);
    return result;
  } finally {
    clearTimeout(timer);
  }
}
