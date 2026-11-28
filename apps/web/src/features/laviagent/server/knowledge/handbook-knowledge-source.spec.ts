import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProblemError, ServiceUnavailableError } from "@lavieco/api-clients";

const getPublishedHandbookPage = vi.fn();
const searchHandbookPassages = vi.fn();
const getHandbookText = vi.fn();
const warn = vi.fn();

vi.mock("server-only", () => ({}));
// No Next data cache in unit tests: the loader runs every time.
vi.mock("next/cache", () => ({ unstable_cache: <T>(fn: T) => fn }));
vi.mock("@/lib/services", () => ({
  contentClient: () => ({ getPublishedHandbookPage, searchHandbookPassages, getHandbookText }),
  webLogger: () => ({ warn }),
}));

const { HandbookKnowledgeSource, handbookPagePassage } =
  await import("./handbook-knowledge-source");

const detail = (text: string) => ({
  page: { number: 12, title: "Chậu cây vỏ sò", alt: "Chậu cây làm từ bột vỏ sò" },
  chapter: { title: "Tự tay làm" },
  text,
});

beforeEach(() => {
  getPublishedHandbookPage.mockReset();
  searchHandbookPassages.mockReset();
  getHandbookText.mockReset();
  warn.mockReset();
});

describe("handbookPagePassage", () => {
  it("gives the published page text with where it comes from", async () => {
    getPublishedHandbookPage.mockResolvedValue(detail("Trộn bột vỏ sò với keo tự nhiên."));
    const passage = await handbookPagePassage("0w0k4yje");
    expect(getPublishedHandbookPage).toHaveBeenCalledWith("0w0k4yje");
    expect(passage?.source).toContain("trang 12: Chậu cây vỏ sò");
    expect(passage?.text).toBe("Trộn bột vỏ sò với keo tự nhiên.");
  });

  it("falls back to the image description for a page without text", async () => {
    getPublishedHandbookPage.mockResolvedValue(detail(""));
    expect((await handbookPagePassage("0w0k4yje"))?.text).toContain("Chậu cây làm từ bột vỏ sò");
  });

  it("answers without the page when it is unknown or the service is down", async () => {
    getPublishedHandbookPage.mockRejectedValue(
      new ServiceProblemError({
        type: "about:blank",
        title: "x",
        status: 404,
        code: "common.not_found",
      }),
    );
    expect(await handbookPagePassage("0w0k4yje")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    getPublishedHandbookPage.mockRejectedValue(new ServiceUnavailableError("unreachable"));
    expect(await handbookPagePassage("0w0k4yje")).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });
});

const unavailable = () =>
  new ServiceProblemError({
    type: "about:blank",
    title: "x",
    status: 503,
    code: "handbook.search_unavailable",
  });

const textPage = {
  key: "aaaa1111",
  number: 3,
  chapterTitle: "Tự tay làm",
  title: "Làm sạch vỏ sò",
  text: "Luộc vỏ sò mười phút, ngâm javel loãng rồi phơi nắng một ngày.",
};

describe("HandbookKnowledgeSource.searchContext", () => {
  const source = new HandbookKnowledgeSource();

  it("uses semantic search with the material name and a short timeout", async () => {
    searchHandbookPassages.mockResolvedValue({
      versionNumber: 2,
      passages: [
        {
          pageKey: "aaaa1111",
          pageNumber: 3,
          chapterTitle: "Tự tay làm",
          pageTitle: "Làm sạch vỏ sò",
          text: "Luộc vỏ sò.",
          score: 0.82,
        },
      ],
    });
    const passages = await source.searchContext("làm sạch thế nào", "shell");
    expect(searchHandbookPassages).toHaveBeenCalledWith(
      { query: "làm sạch thế nào", material: "Vỏ sò", limit: 4 },
      { timeoutMs: 1_500 },
    );
    expect(passages).toEqual([
      {
        source: "Cẩm nang xanh số, trang 3: Làm sạch vỏ sò (chương Tự tay làm)",
        text: "Luộc vỏ sò.",
        page: { key: "aaaa1111", number: 3, title: "Làm sạch vỏ sò" },
      },
    ]);
    expect(getHandbookText).not.toHaveBeenCalled();
  });

  it("takes an empty semantic answer as it is (nothing relevant)", async () => {
    searchHandbookPassages.mockResolvedValue({ versionNumber: null, passages: [] });
    expect(await source.searchContext("điện thoại", undefined)).toEqual([]);
    expect(getHandbookText).not.toHaveBeenCalled();
  });

  it("falls back to keywords quietly when semantic search is off (503)", async () => {
    searchHandbookPassages.mockRejectedValue(unavailable());
    getHandbookText.mockResolvedValue({
      versionNumber: 2,
      accessLevel: "free",
      items: [textPage],
      nextCursor: null,
    });
    const passages = await source.searchContext("làm sạch vỏ sò", undefined);
    expect(passages.map((passage) => passage.page?.key)).toEqual(["aaaa1111"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns and falls back when semantic search times out", async () => {
    searchHandbookPassages.mockRejectedValue(new ServiceUnavailableError("timeout"));
    getHandbookText.mockResolvedValue({
      versionNumber: 2,
      accessLevel: "free",
      items: [textPage],
      nextCursor: null,
    });
    expect(await source.searchContext("vỏ sò", undefined)).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith("laviagent handbook semantic search failed", {
      errorCode: "unavailable",
    });
  });

  it("answers with no handbook passage when both searches fail", async () => {
    searchHandbookPassages.mockRejectedValue(new ServiceUnavailableError("down"));
    getHandbookText.mockRejectedValue(new ServiceUnavailableError("down"));
    expect(await source.searchContext("vỏ sò", "shell")).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
