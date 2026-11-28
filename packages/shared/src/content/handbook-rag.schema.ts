import { z } from "zod";

import { handbookPageKeySchema } from "./handbook.schema";

/**
 * Semantic search in the published handbook for LaviAgent (ADR-0031, docs/07 §6).
 * content-service splits each published page into passages, embeds them and answers
 * `POST /internal/v1/published-handbook/passages/search`; web only calls that route.
 */
export const HANDBOOK_RAG = {
  /**
   * Vector size. Fixed in code, not in env: it is baked into the Atlas Vector Search
   * index (migrations/search-indexes), changing it means a new index and a full re-embed.
   */
  dimensions: 768,
  /** A page up to this length is one passage; a longer one is cut into several. */
  chunkMaxChars: 1_200,
  /** Where a long page is cut (on a sentence end near this length)… */
  chunkTargetChars: 1_000,
  /** …never shorter than this, except the last piece. */
  chunkMinChars: 800,
  /** Characters repeated at the start of the next passage, so no sentence is lost at a cut. */
  chunkOverlapChars: 150,
  queryMaxChars: 600,
  limitMax: 8,
  limitDefault: 5,
} as const;

export const handbookPassageSearchRequestSchema = z.object({
  query: z.string().trim().min(1).max(HANDBOOK_RAG.queryMaxChars),
  /** Material name (e.g. "Vỏ sò"), added to the query: the book has no material tags. */
  material: z.string().trim().max(60).optional(),
  limit: z.number().int().min(1).max(HANDBOOK_RAG.limitMax).default(HANDBOOK_RAG.limitDefault),
});
export type HandbookPassageSearchRequest = z.input<typeof handbookPassageSearchRequestSchema>;

export const handbookPassageSchema = z.object({
  pageKey: handbookPageKeySchema,
  pageNumber: z.number().int().positive(),
  chapterTitle: z.string(),
  pageTitle: z.string(),
  text: z.string(),
  /** Atlas vector score (cosine, 0–1); only passages at or above the threshold come back. */
  score: z.number(),
});
export type HandbookPassage = z.infer<typeof handbookPassageSchema>;

export const handbookPassageSearchResultSchema = z.object({
  /** Handbook version the passages were indexed from; null when nothing matched. */
  versionNumber: z.number().int().positive().nullable(),
  passages: z.array(handbookPassageSchema).max(HANDBOOK_RAG.limitMax),
});
export type HandbookPassageSearchResult = z.infer<typeof handbookPassageSearchResultSchema>;

/** Admin: where the index stands (handbook page, "Lập chỉ mục lại"). */
export const handbookIndexStatusSchema = z.object({
  /** False when content-service has no embedding key: LaviAgent uses keyword search. */
  enabled: z.boolean(),
  embeddingModel: z.string(),
  /** Version of the indexed passages, null before the first index. */
  versionNumber: z.number().int().positive().nullable(),
  publishedVersionNumber: z.number().int().positive().nullable(),
  pages: z.number().int().min(0),
  chunks: z.number().int().min(0),
  indexedAt: z.iso.datetime().nullable(),
});
export type HandbookIndexStatus = z.infer<typeof handbookIndexStatusSchema>;
