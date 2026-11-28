import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { HANDBOOK_RAG } from "@lavieco/shared/content";

import {
  chunkHash,
  chunkKey,
  chunksToEmbed,
  planChunks,
  selectPassages,
  splitPageText,
} from "./chunking";

const sentence = (i: number) =>
  `Câu số ${i} nói về cách làm sạch vỏ sò trước khi dùng cho tranh ghép.`;
const longText = (sentences: number) =>
  Array.from({ length: sentences }, (_, i) => sentence(i)).join(" ");

describe("splitPageText", () => {
  it("keeps a normal page as one passage, whitespace folded", () => {
    expect(splitPageText("  Phân   loại\n\nrác tại nguồn.  ")).toEqual([
      "Phân loại rác tại nguồn.",
    ]);
    expect(splitPageText("   ")).toEqual([]);
  });

  it("cuts a long page on sentence ends, within the size bounds, with overlap", () => {
    const text = longText(60);
    const pieces = splitPageText(text);
    expect(pieces.length).toBeGreaterThan(2);
    for (const piece of pieces.slice(0, -1)) {
      expect(piece.length).toBeGreaterThanOrEqual(HANDBOOK_RAG.chunkMinChars);
      expect(piece.length).toBeLessThanOrEqual(HANDBOOK_RAG.chunkMaxChars);
      expect(piece.endsWith(".")).toBe(true);
    }
    // Each piece starts with the end of the previous one.
    for (let i = 1; i < pieces.length; i += 1) {
      const head = pieces[i]!.slice(0, 40);
      expect(pieces[i - 1]!.includes(head)).toBe(true);
    }
    // Nothing is lost: every sentence is in some piece.
    for (let i = 0; i < 60; i += 1) {
      expect(pieces.some((piece) => piece.includes(sentence(i)))).toBe(true);
    }
  });

  it("falls back to a space, then a hard cut, when there is no sentence end", () => {
    const words = Array.from({ length: 400 }, () => "vỏsò").join(" ");
    const pieces = splitPageText(words);
    expect(pieces.every((piece) => piece.length <= HANDBOOK_RAG.chunkMaxChars)).toBe(true);
    const blob = "x".repeat(3_000);
    const hard = splitPageText(blob);
    expect(hard[0]).toHaveLength(HANDBOOK_RAG.chunkMaxChars);
    expect(hard.join("").length).toBeGreaterThanOrEqual(3_000);
  });
});

describe("planChunks", () => {
  const version = {
    number: 4,
    chapters: [{ id: "c1", slug: "c1", title: "Vỏ sò", tint: "mint", kind: "content" }],
    pages: [
      {
        key: "aaaa1111",
        chapterId: "c1",
        title: "Làm sạch",
        text: "Luộc vỏ sò rồi phơi nắng một ngày cho khô.",
      },
      { key: "bbbb2222", chapterId: "c1", title: "Minh hoạ", text: "  " },
      { key: "cccc3333", chapterId: "c1", title: "Dài", text: longText(40) },
    ],
  } as unknown as Parameters<typeof planChunks>[0];

  it("plans passages in book order, skipping pages without text", () => {
    const chunks = planChunks(version, "free", "gemini-embedding-2");
    expect(chunks[0]).toMatchObject({
      pageKey: "aaaa1111",
      chunkIndex: 0,
      pageNumber: 1,
      chapterTitle: "Vỏ sò",
      pageTitle: "Làm sạch",
      revision: 4,
      accessLevel: "free",
      embeddingModel: "gemini-embedding-2",
    });
    expect(chunks.some((chunk) => chunk.pageKey === "bbbb2222")).toBe(false);
    const long = chunks.filter((chunk) => chunk.pageKey === "cccc3333");
    expect(long.length).toBeGreaterThan(1);
    expect(long.map((chunk) => chunk.chunkIndex)).toEqual(long.map((_, i) => i));
    expect(long[0]!.pageNumber).toBe(3);
  });

  it("hashes text, titles and the model, so any of them changing re-embeds", () => {
    const base = { model: "m", pageTitle: "T", chapterTitle: "C", text: "x" };
    const hash = chunkHash(base);
    expect(chunkHash(base)).toBe(hash);
    expect(chunkHash({ ...base, text: "y" })).not.toBe(hash);
    expect(chunkHash({ ...base, pageTitle: "U" })).not.toBe(hash);
    expect(chunkHash({ ...base, model: "n" })).not.toBe(hash);
  });
});

describe("chunksToEmbed", () => {
  const planned = planChunks(
    {
      number: 1,
      chapters: [{ id: "c", slug: "c", title: "C", tint: "mint", kind: "content" }],
      pages: [
        {
          key: "aaaa1111",
          chapterId: "c",
          title: "A",
          text: "Một đoạn chữ đủ dài để được lập chỉ mục.",
        },
        {
          key: "bbbb2222",
          chapterId: "c",
          title: "B",
          text: "Một đoạn chữ khác cũng đủ dài để lập chỉ mục.",
        },
      ],
    } as unknown as Parameters<typeof planChunks>[0],
    "free",
    "m",
  );

  it("skips passages whose hash did not change", () => {
    const existing = new Map([[chunkKey(planned[0]!), planned[0]!.textHash]]);
    expect(chunksToEmbed(planned, existing, false).map((chunk) => chunk.pageKey)).toEqual([
      "bbbb2222",
    ]);
  });

  it("re-embeds a changed hash, and everything when forced", () => {
    const existing = new Map(planned.map((chunk) => [chunkKey(chunk), "old"]));
    expect(chunksToEmbed(planned, existing, false)).toHaveLength(2);
    const same = new Map(planned.map((chunk) => [chunkKey(chunk), chunk.textHash]));
    expect(chunksToEmbed(planned, same, true)).toHaveLength(2);
  });
});

describe("selectPassages", () => {
  it("keeps hits above the threshold, the best one per page, up to the limit", () => {
    const hits = [
      { pageKey: "a", score: 0.9 },
      { pageKey: "a", score: 0.85 },
      { pageKey: "b", score: 0.8 },
      { pageKey: "c", score: 0.75 },
      { pageKey: "d", score: 0.5 },
    ];
    expect(selectPassages(hits, 0.7, 5).map((hit) => hit.pageKey)).toEqual(["a", "b", "c"]);
    expect(selectPassages(hits, 0.7, 2).map((hit) => hit.pageKey)).toEqual(["a", "b"]);
    expect(selectPassages(hits, 0.95, 5)).toEqual([]);
  });
});

describe("Atlas vector index definition", () => {
  it("has the vector size of the embeddings (a mismatch makes every search fail)", () => {
    const spec = JSON.parse(
      readFileSync(
        resolve(__dirname, "../../../../migrations/search-indexes/handbook-chunks.json"),
        "utf8",
      ),
    ) as { definition: { fields: { type: string; numDimensions?: number; path: string }[] } };
    const vector = spec.definition.fields.find((field) => field.type === "vector");
    expect(vector).toMatchObject({ path: "embedding", numDimensions: HANDBOOK_RAG.dimensions });
    expect(spec.definition.fields).toContainEqual({ type: "filter", path: "accessLevel" });
    // The migration creates the same index as the setup command.
    const migration = createRequire(__filename)(
      resolve(__dirname, "../../../../migrations/202611280001-handbook-chunks.cjs"),
    ) as { VECTOR_INDEX: { definition: unknown } };
    expect(migration.VECTOR_INDEX.definition).toEqual(spec.definition);
  });
});

describe("passages of PDF text", () => {
  it("join the syllables pdftotext split, so search matches real words", () => {
    expect(splitPageText("Một chiế c vỏ sò, một nắ p chai.")).toEqual([
      "Một chiếc vỏ sò, một nắp chai.",
    ]);
  });
});
