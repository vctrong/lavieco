import { describe, expect, it } from "vitest";

import { KEYWORD_EXCERPT_CHARS, keywordPassages, type KeywordPage } from "./keyword-passages";

const page = (key: string, number: number, title: string, text: string): KeywordPage => ({
  key,
  number,
  chapterTitle: "Tự tay làm",
  title,
  text,
});

const pages = [
  page("aaaa1111", 3, "Làm sạch vỏ sò", "Luộc vỏ sò mười phút, ngâm javel loãng rồi phơi nắng."),
  page(
    "bbbb2222",
    5,
    "Rác nguy hại",
    "Pin cũ và bóng đèn hỏng cần gói kín, mang tới điểm thu gom.",
  ),
  page("cccc3333", 8, "Sống xanh", "Sống xanh mỗi ngày: mang bình nước riêng, so sánh bao bì."),
];

describe("keywordPassages", () => {
  it("finds the page about the question, accent-insensitive, title first", () => {
    const hits = keywordPassages(pages, "lam sach vo so the nao", { limit: 4 });
    expect(hits.map((hit) => hit.key)).toEqual(["aaaa1111"]);
    expect(hits[0]!.excerpt).toContain("Luộc vỏ sò");
  });

  it("matches whole syllables: 'sò' never matches inside 'sống' or 'so sánh'", () => {
    const hits = keywordPassages(pages, "vỏ sò", { limit: 4 });
    expect(hits.map((hit) => hit.key)).toEqual(["aaaa1111"]);
  });

  it("drops weak matches and questions made of filler words only", () => {
    expect(keywordPassages(pages, "bạn có thể cho mình biết không", { limit: 4 })).toEqual([]);
    expect(keywordPassages(pages, "điện thoại", { limit: 4 })).toEqual([]);
  });

  it("ranks by score, at most `limit`, with an excerpt around the match on long pages", () => {
    const long = page(
      "dddd4444",
      9,
      "Pin",
      `${"Mở đầu dài về môi trường. ".repeat(80)}Pin cũ là rác nguy hại, đừng bỏ chung.`,
    );
    const hits = keywordPassages([...pages, long], "pin cũ rác nguy hại", { limit: 1 });
    expect(hits).toHaveLength(1);
    const all = keywordPassages([...pages, long], "pin cũ rác nguy hại", { limit: 4 });
    const excerpt = all.find((hit) => hit.key === "dddd4444")!.excerpt;
    expect(excerpt.length).toBeLessThanOrEqual(KEYWORD_EXCERPT_CHARS + 2);
    expect(excerpt).toContain("Pin cũ là rác nguy hại");
  });
});
