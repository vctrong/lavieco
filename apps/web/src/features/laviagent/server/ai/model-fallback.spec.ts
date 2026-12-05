import { APICallError, type TextStreamPart, type ToolSet } from "ai";
import { describe, expect, it, vi } from "vitest";

import {
  PRIMARY_DEADLINE,
  callWithFallback,
  isRetryableModelError,
  streamWithFallback,
  type StreamAttempt,
} from "./model-fallback";

type Part = TextStreamPart<ToolSet>;

const apiError = (statusCode: number) =>
  new APICallError({
    message: "x",
    url: "https://example.test",
    requestBodyValues: {},
    statusCode,
  });

const text = (value: string) => ({ type: "text-delta", id: "t", text: value }) as Part;
const start = { type: "start" } as Part;
const errorPart = (error: unknown) => ({ type: "error", error }) as Part;

/** A stream that yields its parts, or waits for the abort signal when told to hang. */
function attempt(model: string, parts: Part[], options: { hang?: boolean } = {}): StreamAttempt {
  return {
    model,
    start: (signal) =>
      new ReadableStream<Part>({
        async start(controller) {
          for (const part of parts) controller.enqueue(part);
          if (options.hang) {
            await new Promise<void>((resolve) =>
              signal.addEventListener("abort", () => resolve(), { once: true }),
            );
            controller.enqueue({ type: "abort" } as Part);
          }
          controller.close();
        },
      }),
  };
}

async function collect(stream: ReadableStream<Part>) {
  const parts: Part[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return parts;
    parts.push(value);
  }
}

const textsOf = (parts: Part[]) =>
  parts.flatMap((part) => (part.type === "text-delta" ? [part.text] : []));

describe("isRetryableModelError", () => {
  it("retries quota, provider failures and the deadline, not our mistakes", () => {
    expect(isRetryableModelError(apiError(429))).toBe(true);
    expect(isRetryableModelError(apiError(503))).toBe(true);
    expect(isRetryableModelError(apiError(500))).toBe(true);
    expect(isRetryableModelError({ lastError: apiError(503) })).toBe(true);
    expect(isRetryableModelError(PRIMARY_DEADLINE)).toBe(true);
    expect(isRetryableModelError(apiError(400))).toBe(false);
    expect(isRetryableModelError(apiError(404))).toBe(false);
    expect(isRetryableModelError(new Error("boom"))).toBe(false);
  });
});

describe("streamWithFallback", () => {
  const signal = () => new AbortController().signal;

  it("keeps the first model when it answers", async () => {
    const onModel = vi.fn();
    const parts = await collect(
      streamWithFallback({
        primary: attempt("main", [start, text("Chào"), text(" bạn")]),
        fallback: attempt("lite", [text("không dùng")]),
        deadlineMs: 1_000,
        signal: signal(),
        onModel,
      }),
    );
    expect(textsOf(parts)).toEqual(["Chào", " bạn"]);
    expect(parts[0]).toEqual(start);
    expect(onModel).toHaveBeenCalledWith("main", false);
  });

  it("switches on a 429 or 503 before the first word, dropping the first model's parts", async () => {
    for (const status of [429, 503]) {
      const onModel = vi.fn();
      const onSwitch = vi.fn();
      const parts = await collect(
        streamWithFallback({
          primary: attempt("main", [start, errorPart(apiError(status))]),
          fallback: attempt("lite", [start, text("Dự phòng")]),
          deadlineMs: 1_000,
          signal: signal(),
          onModel,
          onSwitch,
        }),
      );
      expect(textsOf(parts)).toEqual(["Dự phòng"]);
      expect(parts.filter((part) => part.type === "start")).toHaveLength(1);
      expect(parts.some((part) => part.type === "error")).toBe(false);
      expect(onSwitch).toHaveBeenCalledWith({ reason: "provider_error", statusCode: status });
      expect(onModel).toHaveBeenCalledWith("lite", true);
    }
  });

  it("switches when the first model stays silent past the deadline", async () => {
    const onSwitch = vi.fn();
    const parts = await collect(
      streamWithFallback({
        primary: attempt("main", [start], { hang: true }),
        fallback: attempt("lite", [text("Kịp rồi")]),
        deadlineMs: 20,
        signal: signal(),
        onSwitch,
      }),
    );
    expect(textsOf(parts)).toEqual(["Kịp rồi"]);
    expect(onSwitch).toHaveBeenCalledWith({ reason: "deadline" });
  });

  it("does not switch on a 400 or 404: the error goes through", async () => {
    for (const status of [400, 404]) {
      const fallback = attempt("lite", [text("không dùng")]);
      const spy = vi.spyOn(fallback, "start");
      const parts = await collect(
        streamWithFallback({
          primary: attempt("main", [start, errorPart(apiError(status))]),
          fallback,
          deadlineMs: 1_000,
          signal: signal(),
        }),
      );
      expect(parts.some((part) => part.type === "error")).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    }
  });

  it("never switches after the first word", async () => {
    const onSwitch = vi.fn();
    const parts = await collect(
      streamWithFallback({
        primary: attempt("main", [text("Đang"), errorPart(apiError(503))]),
        fallback: attempt("lite", [text("không dùng")]),
        deadlineMs: 1_000,
        signal: signal(),
        onSwitch,
      }),
    );
    expect(textsOf(parts)).toEqual(["Đang"]);
    expect(parts.at(-1)?.type).toBe("error");
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("does not switch when the visitor stopped", async () => {
    const controller = new AbortController();
    controller.abort("cancel");
    const onSwitch = vi.fn();
    await collect(
      streamWithFallback({
        primary: attempt("main", [errorPart(apiError(503))]),
        fallback: attempt("lite", [text("không dùng")]),
        deadlineMs: 1_000,
        signal: controller.signal,
        onSwitch,
      }),
    );
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("passes the first stream through untouched without a fallback model", async () => {
    const parts = await collect(
      streamWithFallback({
        primary: attempt("main", [errorPart(apiError(503))]),
        fallback: null,
        deadlineMs: 1,
        signal: signal(),
      }),
    );
    expect(parts.map((part) => part.type)).toEqual(["error"]);
  });
});

describe("callWithFallback", () => {
  const signal = () => new AbortController().signal;

  it("uses the fallback once when the first call fails with 503", async () => {
    const onModel = vi.fn();
    const result = await callWithFallback({
      primary: { model: "main", run: () => Promise.reject(apiError(503)) },
      fallback: { model: "lite", run: () => Promise.resolve("ok") },
      deadlineMs: 1_000,
      signal: signal(),
      onModel,
    });
    expect(result).toBe("ok");
    expect(onModel).toHaveBeenCalledWith("lite", true);
  });

  it("uses the fallback when the first call is too slow", async () => {
    const onSwitch = vi.fn();
    const result = await callWithFallback({
      primary: {
        model: "main",
        run: (s) =>
          new Promise((_, reject) =>
            s.addEventListener("abort", () => reject(new Error("aborted"))),
          ),
      },
      fallback: { model: "lite", run: () => Promise.resolve("ok") },
      deadlineMs: 20,
      signal: signal(),
      onSwitch,
    });
    expect(result).toBe("ok");
    expect(onSwitch).toHaveBeenCalledWith({ reason: "deadline" });
  });

  it("rethrows a 400 without trying the fallback", async () => {
    const run = vi.fn(() => Promise.resolve("no"));
    await expect(
      callWithFallback({
        primary: { model: "main", run: () => Promise.reject(apiError(400)) },
        fallback: { model: "lite", run },
        deadlineMs: 1_000,
        signal: signal(),
      }),
    ).rejects.toBeInstanceOf(APICallError);
    expect(run).not.toHaveBeenCalled();
  });

  it("does not retry after the request itself was aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const run = vi.fn(() => Promise.resolve("no"));
    await expect(
      callWithFallback({
        primary: { model: "main", run: () => Promise.reject(apiError(503)) },
        fallback: { model: "lite", run },
        deadlineMs: 1_000,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(APICallError);
    expect(run).not.toHaveBeenCalled();
  });
});
