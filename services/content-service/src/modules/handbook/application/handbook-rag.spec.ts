import { describe, expect, it, vi } from "vitest";

import type { OutboxPort, UnitOfWork } from "@lavieco/service-kit/ports";
import { isDomainError } from "@lavieco/shared";

import type { AuditTrail } from "../../audit";
import { chunkKey } from "../domain/chunking";
import type { HandbookRecord, VersionRecord } from "../domain/handbook";
import { HandbookRag } from "./handbook-rag";
import type { HandbookRepository } from "./ports/handbook-repository.port";
import type {
  ChunkHit,
  ChunkWrite,
  Embedder,
  HandbookChunkRepository,
} from "./ports/handbook-rag.ports";

const page = (key: string, text: string, title = key) => ({
  id: key,
  key,
  chapterId: "c1",
  title,
  alt: "",
  image: { mediaId: "m", publicId: "p", width: 1, height: 1 },
  text,
  textSource: "pdf",
  hotspots: [],
});

const version = (number: number, pages: ReturnType<typeof page>[]) =>
  ({
    id: `v${number}`,
    number,
    chapters: [{ id: "c1", slug: "c1", title: "Vỏ sò", tint: "mint", kind: "content" }],
    pages,
  }) as unknown as VersionRecord;

function setup(published: VersionRecord | null) {
  const stored = new Map<string, ChunkWrite>();
  const chunks: HandbookChunkRepository = {
    hashes: async () => new Map([...stored].map(([key, chunk]) => [key, chunk.textHash])),
    write: async (writes) => {
      for (const write of writes) {
        const previous = stored.get(chunkKey(write));
        stored.set(chunkKey(write), {
          ...write,
          embedding: write.embedding ?? previous?.embedding,
        });
      }
    },
    removeOtherRevisions: async (revision) => {
      let removed = 0;
      for (const [key, chunk] of stored) {
        if (chunk.revision !== revision) {
          stored.delete(key);
          removed += 1;
        }
      }
      return removed;
    },
    removeAll: async () => {
      const size = stored.size;
      stored.clear();
      return size;
    },
    stats: async () => ({ chunks: stored.size, pages: 0, revision: null, indexedAt: null }),
    nearest: vi.fn(async (): Promise<ChunkHit[]> => []),
  };
  const embedder: Embedder = {
    model: "fake-embedding",
    embedDocuments: vi.fn(async (docs) => docs.map(() => [0.1, 0.2])),
    embedQuery: vi.fn(async () => [0.3, 0.4]),
  };
  const handbooks = {
    findBySlug: async () =>
      ({
        id: "h",
        slug: "cam-nang-xanh",
        accessLevel: "free",
        publishedVersionId: published?.id ?? null,
      }) as HandbookRecord,
    findVersion: async () => published,
  } as unknown as HandbookRepository;
  const unitOfWork: UnitOfWork = { run: (work) => work({} as never) };
  const outbox: OutboxPort = { enqueue: vi.fn(async () => undefined) } as unknown as OutboxPort;
  const audit = { record: vi.fn(async () => undefined) } as unknown as AuditTrail;
  const make = (withEmbedder = true) =>
    new HandbookRag(handbooks, chunks, unitOfWork, outbox, audit, {
      embedder: withEmbedder ? embedder : null,
      embeddingModel: "fake-embedding",
      minScore: 0.7,
    });
  return { make, stored, embedder, chunks, outbox, audit };
}

const TEXT_A = "Luộc vỏ sò mười phút rồi phơi nắng một ngày cho thật khô.";
const TEXT_B = "Pin cũ là rác nguy hại, gói kín và mang tới điểm thu gom.";

describe("HandbookRag.reindex", () => {
  it("embeds every passage the first time, then only what changed", async () => {
    const first = setup(version(1, [page("aaaa1111", TEXT_A), page("bbbb2222", TEXT_B)]));
    const outcome = await first.make().reindex();
    expect(outcome).toMatchObject({ status: "indexed", chunks: 2, embedded: 2, removed: 0 });

    // Same text, a new version number: no embedding call, the vectors are kept.
    const again = setup(
      version(2, [page("aaaa1111", TEXT_A), page("bbbb2222", `${TEXT_B} Thêm.`)]),
    );
    for (const [key, chunk] of first.stored) again.stored.set(key, chunk);
    const second = await again.make().reindex();
    expect(second).toMatchObject({ status: "indexed", versionNumber: 2, embedded: 1 });
    expect(again.embedder.embedDocuments).toHaveBeenCalledTimes(1);
    expect(again.stored.get("aaaa1111#0")).toMatchObject({ revision: 2, embedding: [0.1, 0.2] });
  });

  it("removes the passages of pages taken out of the book", async () => {
    const before = setup(version(1, [page("aaaa1111", TEXT_A), page("bbbb2222", TEXT_B)]));
    await before.make().reindex();
    const after = setup(version(2, [page("aaaa1111", TEXT_A)]));
    for (const [key, chunk] of before.stored) after.stored.set(key, chunk);
    const outcome = await after.make().reindex();
    expect(outcome).toMatchObject({ removed: 1 });
    expect([...after.stored.keys()]).toEqual(["aaaa1111#0"]);
  });

  it("re-embeds everything when forced", async () => {
    const env = setup(version(1, [page("aaaa1111", TEXT_A), page("bbbb2222", TEXT_B)]));
    await env.make().reindex();
    const outcome = await env.make().reindex(true);
    expect(outcome).toMatchObject({ embedded: 2 });
  });

  it("clears the passages of an unpublished book, and does nothing without a key", async () => {
    const env = setup(null);
    env.stored.set("x#0", { pageKey: "x" } as ChunkWrite);
    expect(await env.make().reindex()).toEqual({ status: "cleared", removed: 1 });
    expect(await env.make(false).reindex()).toEqual({ status: "disabled" });
  });
});

describe("HandbookRag.search", () => {
  it("embeds the question with the material and keeps the best passage per page", async () => {
    const env = setup(version(1, []));
    vi.mocked(env.chunks.nearest).mockResolvedValue([
      {
        pageKey: "a",
        pageNumber: 3,
        chapterTitle: "C",
        pageTitle: "A",
        text: "x",
        revision: 7,
        score: 0.9,
      },
      {
        pageKey: "a",
        pageNumber: 3,
        chapterTitle: "C",
        pageTitle: "A",
        text: "y",
        revision: 7,
        score: 0.8,
      },
      {
        pageKey: "b",
        pageNumber: 5,
        chapterTitle: "C",
        pageTitle: "B",
        text: "z",
        revision: 7,
        score: 0.6,
      },
    ]);
    const result = await env.make().search({ query: "làm sạch", material: "Vỏ sò", limit: 5 });
    expect(env.embedder.embedQuery).toHaveBeenCalledWith("làm sạch (Vỏ sò)");
    expect(env.chunks.nearest).toHaveBeenCalledWith([0.3, 0.4], {
      limit: 10,
      candidates: 200,
      accessLevels: ["free"],
    });
    expect(result).toEqual({
      versionNumber: 7,
      passages: [
        { pageKey: "a", pageNumber: 3, chapterTitle: "C", pageTitle: "A", text: "x", score: 0.9 },
      ],
    });
  });

  it("answers search_unavailable without a key or when vector search fails", async () => {
    const env = setup(version(1, []));
    const code = async (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: unknown) => (isDomainError(error) ? error.code : "other"),
      );
    expect(await code(env.make(false).search({ query: "a" }))).toBe("handbook.search_unavailable");
    vi.mocked(env.chunks.nearest).mockRejectedValue(new Error("$vectorSearch not supported"));
    expect(await code(env.make().search({ query: "a" }))).toBe("handbook.search_unavailable");
  });
});

describe("HandbookRag.requestRebuild", () => {
  it("queues a forced index job and records the audit in one transaction", async () => {
    const env = setup(version(3, []));
    await env
      .make()
      .requestRebuild({ userId: "u", name: "", roles: ["super_admin"], requestId: null });
    expect(env.outbox.enqueue).toHaveBeenCalledWith(
      {},
      { type: "handbook.index", payload: { versionId: "v3", force: true } },
    );
    expect(env.audit.record).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ action: "handbook.reindex" }),
      expect.any(Date),
    );
  });
});
