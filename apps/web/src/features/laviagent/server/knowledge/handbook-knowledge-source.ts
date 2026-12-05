import "server-only";

import { unstable_cache } from "next/cache";

import { isServiceProblem } from "@lavieco/api-clients";
import { HANDBOOK_CACHE_TAG } from "@lavieco/shared/content";

import { contentClient, webLogger } from "@/lib/services";

import { HANDBOOK_PASSAGES_MAX, HANDBOOK_SEARCH_TIMEOUT_MS } from "../../constants/config";
import type { MaterialId } from "../../types";
import { keywordPassages, type KeywordPage } from "../../utils/keyword-passages";
import { staticData } from "./catalog";
import type { ContextPassage, KnowledgeSource } from "./knowledge-source";

/** Characters of a page given to the model (a designed page holds far less). */
const PAGE_TEXT_MAX = 2_500;
/** Pages fetched per call when loading the whole text for the keyword fallback. */
const TEXT_PAGE_SIZE = 100;
/** Fallback lifetime; a publish revalidates `content:handbook` at once (ADR-0029). */
const CACHE_SECONDS = 3_600;

const pageSource = (page: { number: number; title: string; chapterTitle: string }) =>
  `Cẩm nang xanh số, trang ${page.number}: ${page.title}${page.chapterTitle ? ` (chương ${page.chapterTitle})` : ""}`;

/**
 * "Hỏi LaviAgent về trang này" (ADR-0029): the published text of the page the visitor
 * was reading, loaded here from content-service by its key. The browser only sends the
 * key, so the prompt never carries text a visitor typed in the address bar. Null when
 * the page is unknown, unpublished or content-service is down: the chat still answers.
 */
export async function handbookPagePassage(key: string): Promise<ContextPassage | null> {
  try {
    const detail = await contentClient().getPublishedHandbookPage(key);
    const text = detail.text.trim();
    return {
      source: `Trang Cẩm nang người dùng đang đọc (trang ${detail.page.number}: ${detail.page.title}, chương ${detail.chapter.title})`,
      text: text
        ? text.slice(0, PAGE_TEXT_MAX)
        : `(Trang này chưa có chữ. Mô tả ảnh: ${detail.page.alt})`,
      page: { key, number: detail.page.number, title: detail.page.title },
    };
  } catch (error) {
    if (!(isServiceProblem(error) && error.status === 404)) {
      webLogger().warn("laviagent handbook page unavailable", {
        errorCode: isServiceProblem(error) ? error.code : "unavailable",
      });
    }
    return null;
  }
}

/** Every published page with its text, for the keyword fallback; dropped on publish. */
const cachedHandbookText = unstable_cache(
  async (): Promise<KeywordPage[]> => {
    const pages: KeywordPage[] = [];
    let cursor: number | null = 0;
    while (cursor !== null) {
      const chunk = await contentClient().getHandbookText(cursor, TEXT_PAGE_SIZE);
      pages.push(...chunk.items);
      cursor = chunk.nextCursor;
    }
    return pages;
  },
  ["laviagent-handbook-text", "v1"],
  { tags: [HANDBOOK_CACHE_TAG], revalidate: CACHE_SECONDS },
);

const errorCodeOf = (error: unknown) => (isServiceProblem(error) ? error.code : "unavailable");

/**
 * The Digital Green Handbook as LaviAgent's knowledge (ADR-0031, docs/07 §6):
 * 1. semantic search in content-service (Gemini embeddings + Atlas Vector Search), with
 *    a 1.5 s budget so the chat never waits on it;
 * 2. when that is off or failing: keyword scoring over the published text (cached);
 * 3. when that fails too: no handbook passage, the chat answers anyway (logged).
 * An empty semantic answer is an answer (nothing relevant), not a failure.
 */
export class HandbookKnowledgeSource implements KnowledgeSource {
  async getIdeasByMaterial() {
    return [];
  }

  async getIdea() {
    return null;
  }

  async getKits() {
    return [];
  }

  async getKit() {
    return null;
  }

  async searchContext(query: string, material: MaterialId | undefined): Promise<ContextPassage[]> {
    const materialName = staticData().materials.find((item) => item.id === material)?.name;
    try {
      const result = await contentClient().searchHandbookPassages(
        {
          query,
          ...(materialName ? { material: materialName } : {}),
          limit: HANDBOOK_PASSAGES_MAX,
        },
        { timeoutMs: HANDBOOK_SEARCH_TIMEOUT_MS },
      );
      return result.passages.map((passage) => ({
        source: pageSource({
          number: passage.pageNumber,
          title: passage.pageTitle,
          chapterTitle: passage.chapterTitle,
        }),
        text: passage.text,
        page: { key: passage.pageKey, number: passage.pageNumber, title: passage.pageTitle },
      }));
    } catch (error) {
      // 503 = semantic search off (no key, local MongoDB): expected, not worth a warning.
      if (!(isServiceProblem(error) && error.status === 503)) {
        webLogger().warn("laviagent handbook semantic search failed", {
          errorCode: errorCodeOf(error),
        });
      }
    }
    try {
      const pages = await cachedHandbookText();
      return keywordPassages(pages, materialName ? `${query} ${materialName}` : query, {
        limit: HANDBOOK_PASSAGES_MAX,
      }).map((hit) => ({
        source: pageSource(hit),
        text: hit.excerpt,
        page: { key: hit.key, number: hit.number, title: hit.title },
      }));
    } catch (error) {
      if (!(isServiceProblem(error) && error.status === 404)) {
        webLogger().warn("laviagent handbook keyword fallback failed", {
          errorCode: errorCodeOf(error),
        });
      }
      return [];
    }
  }
}
