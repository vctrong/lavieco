import { createHash } from "node:crypto";

import { HANDBOOK_RAG, type HandbookAccessLevel } from "@lavieco/shared/content";

import { textIsMissing, type VersionRecord } from "./handbook";
import { repairSplitSyllables } from "./vietnamese-text";

/**
 * Passages of the published handbook for LaviAgent's semantic search (ADR-0031). A
 * designed A5 page holds little text: most pages are one passage; a long one is cut
 * on sentence ends, each piece repeating the end of the previous one so a sentence
 * that straddles a cut is never lost. Pure: the indexer embeds what this plans.
 */

export type PlannedChunk = {
  pageKey: string;
  chunkIndex: number;
  pageNumber: number;
  chapterId: string;
  chapterTitle: string;
  pageTitle: string;
  revision: number;
  accessLevel: HandbookAccessLevel;
  text: string;
  /** Changes when anything that goes into the embedding changes (text, titles, model). */
  textHash: string;
  embeddingModel: string;
};

const SENTENCE_END = /[.!?…;:](?=\s)/g;

/** Folded whitespace, and syllables split by PDF extraction joined back ("chiế c"). */
const normalize = (text: string) => repairSplitSyllables(text).replace(/\s+/g, " ").trim();

/** Best cut in `text` for a piece starting at `start`: a sentence end, else a space. */
function cutAt(text: string, start: number): number {
  const { chunkMinChars, chunkTargetChars, chunkMaxChars } = HANDBOOK_RAG;
  const window = text.slice(start + chunkMinChars, start + chunkMaxChars);
  let best = -1;
  for (const match of window.matchAll(SENTENCE_END)) {
    const at = start + chunkMinChars + match.index + 1;
    // The sentence end closest to the target length wins.
    if (
      best < 0 ||
      Math.abs(at - start - chunkTargetChars) < Math.abs(best - start - chunkTargetChars)
    ) {
      best = at;
    }
  }
  if (best > 0) return best;
  const space = text.lastIndexOf(" ", start + chunkMaxChars);
  return space > start + chunkMinChars ? space : start + chunkMaxChars;
}

/** Start of the next piece: `chunkOverlapChars` before the cut, on a word boundary. */
function nextStart(text: string, cut: number, start: number): number {
  const back = cut - HANDBOOK_RAG.chunkOverlapChars;
  if (back <= start) return cut;
  const space = text.indexOf(" ", back);
  return space >= 0 && space < cut ? space + 1 : back;
}

/** A page's text as passages: one when it fits, overlapping pieces otherwise. */
export function splitPageText(raw: string): string[] {
  const text = normalize(raw);
  if (!text) return [];
  if (text.length <= HANDBOOK_RAG.chunkMaxChars) return [text];
  const pieces: string[] = [];
  let start = 0;
  while (start < text.length) {
    if (text.length - start <= HANDBOOK_RAG.chunkMaxChars) {
      pieces.push(text.slice(start).trim());
      break;
    }
    const cut = cutAt(text, start);
    pieces.push(text.slice(start, cut).trim());
    start = nextStart(text, cut, start);
  }
  return pieces.filter((piece) => piece.length > 0);
}

export function chunkHash(parts: {
  model: string;
  pageTitle: string;
  chapterTitle: string;
  text: string;
}): string {
  return createHash("sha256")
    .update(
      [parts.model, HANDBOOK_RAG.dimensions, parts.chapterTitle, parts.pageTitle, parts.text].join(
        "\u0000",
      ),
    )
    .digest("hex");
}

/**
 * Every passage of a published version, in book order. Pages without readable text
 * (pure illustrations) have none. The page number is the position in the book, as on
 * the public reader (`searchablePages`).
 */
export function planChunks(
  version: Pick<VersionRecord, "number" | "chapters" | "pages">,
  accessLevel: HandbookAccessLevel,
  model: string,
): PlannedChunk[] {
  const chapters = new Map(version.chapters.map((chapter) => [chapter.id, chapter.title]));
  return version.pages.flatMap((page, index) => {
    if (textIsMissing(page.text)) return [];
    const chapterTitle = chapters.get(page.chapterId) ?? "";
    return splitPageText(page.text).map((text, chunkIndex) => ({
      pageKey: page.key,
      chunkIndex,
      pageNumber: index + 1,
      chapterId: page.chapterId,
      chapterTitle,
      pageTitle: page.title,
      revision: version.number,
      accessLevel,
      text,
      textHash: chunkHash({ model, pageTitle: page.title, chapterTitle, text }),
      embeddingModel: model,
    }));
  });
}

export const chunkKey = (chunk: { pageKey: string; chunkIndex: number }) =>
  `${chunk.pageKey}#${chunk.chunkIndex}`;

/** The passages whose embedding must be (re)computed: new, changed, or all when forced. */
export function chunksToEmbed(
  planned: readonly PlannedChunk[],
  existing: ReadonlyMap<string, string>,
  force: boolean,
): PlannedChunk[] {
  return force
    ? [...planned]
    : planned.filter((chunk) => existing.get(chunkKey(chunk)) !== chunk.textHash);
}

/**
 * Search hits → passages for the prompt: at or above the score threshold, one passage
 * per page (the best), at most `limit`. Hits arrive best first.
 */
export function selectPassages<T extends { pageKey: string; score: number }>(
  hits: readonly T[],
  minScore: number,
  limit: number,
): T[] {
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const hit of hits) {
    if (hit.score < minScore || seen.has(hit.pageKey)) continue;
    seen.add(hit.pageKey);
    kept.push(hit);
    if (kept.length >= limit) break;
  }
  return kept;
}
