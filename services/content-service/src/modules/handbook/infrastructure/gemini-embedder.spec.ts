import { describe, expect, it, vi } from "vitest";

import { HANDBOOK_RAG } from "@lavieco/shared/content";

import { EmbeddingError, GeminiEmbedder } from "./gemini-embedder";

const vector = () => Array.from({ length: HANDBOOK_RAG.dimensions }, () => 0.01);

function fakeFetch(status: number, count: number) {
  return vi.fn(
    async () =>
      new Response(
        JSON.stringify({ embeddings: Array.from({ length: count }, () => ({ values: vector() })) }),
        { status },
      ),
  );
}

const bodyOf = (fetchImpl: ReturnType<typeof fakeFetch>) =>
  JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as {
    requests: {
      content: { parts: { text: string }[] };
      outputDimensionality: number;
      taskType?: string;
    }[];
  };

describe("GeminiEmbedder", () => {
  it("writes the task into the text for gemini-embedding-2 (no taskType)", async () => {
    const fetchImpl = fakeFetch(200, 2);
    const embedder = new GeminiEmbedder("key", "gemini-embedding-2", fetchImpl);
    const vectors = await embedder.embedDocuments([
      { title: "Làm sạch", text: "Luộc vỏ sò." },
      { title: "", text: "Phơi nắng." },
    ]);
    expect(vectors).toHaveLength(2);
    const body = bodyOf(fetchImpl);
    expect(body.requests[0]!.content.parts[0]!.text).toBe("title: Làm sạch | text: Luộc vỏ sò.");
    expect(body.requests[1]!.content.parts[0]!.text).toBe("title: none | text: Phơi nắng.");
    expect(body.requests[0]!.outputDimensionality).toBe(HANDBOOK_RAG.dimensions);
    expect(body.requests[0]!.taskType).toBeUndefined();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("models/gemini-embedding-2:batchEmbedContents");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe("key");
  });

  it("formats the question as a search query", async () => {
    const fetchImpl = fakeFetch(200, 1);
    await new GeminiEmbedder("key", "gemini-embedding-2", fetchImpl).embedQuery("vỏ sò");
    expect(bodyOf(fetchImpl).requests[0]!.content.parts[0]!.text).toBe(
      "task: search result | query: vỏ sò",
    );
  });

  it("uses taskType with gemini-embedding-001", async () => {
    const fetchImpl = fakeFetch(200, 1);
    await new GeminiEmbedder("key", "gemini-embedding-001", fetchImpl).embedQuery("vỏ sò");
    expect(bodyOf(fetchImpl).requests[0]).toMatchObject({
      taskType: "RETRIEVAL_QUERY",
      content: { parts: [{ text: "vỏ sò" }] },
    });
  });

  it("fails with the HTTP status, and on a wrong-sized answer", async () => {
    await expect(
      new GeminiEmbedder("key", "gemini-embedding-2", fakeFetch(429, 0)).embedQuery("a"),
    ).rejects.toEqual(new EmbeddingError(429));
    await expect(
      new GeminiEmbedder("key", "gemini-embedding-2", fakeFetch(200, 2)).embedQuery("a"),
    ).rejects.toBeInstanceOf(EmbeddingError);
  });
});
