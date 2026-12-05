import { normalizeSearchText } from "./normalize-search-text";

/**
 * Keyword fallback over the handbook (docs/07 §6, ADR-0031): used when semantic search
 * is off or failing. Vietnamese words are syllables ("vỏ sò" = two words), so whole
 * syllables are matched (never inside another word) and consecutive pairs score extra.
 */

export type KeywordPage = {
  key: string;
  number: number;
  chapterTitle: string;
  title: string;
  text: string;
};

export type KeywordHit = KeywordPage & { score: number; excerpt: string };

/** Very common syllables that say nothing about the topic of a question. */
const STOPWORDS = new Set([
  "a",
  "ai",
  "ban",
  "bao",
  "bi",
  "cac",
  "can",
  "cho",
  "co",
  "cua",
  "da",
  "dang",
  "de",
  "di",
  "do",
  "duoc",
  "gi",
  "hay",
  "khi",
  "khong",
  "la",
  "lai",
  "ma",
  "minh",
  "mot",
  "nao",
  "nay",
  "neu",
  "nhe",
  "nhu",
  "nhung",
  "o",
  "ra",
  "roi",
  "sao",
  "se",
  "the",
  "thi",
  "toi",
  "tu",
  "va",
  "vao",
  "ve",
  "voi",
  "vi",
]);

/** A passage keeps at most this much of a page, around its best match. */
export const KEYWORD_EXCERPT_CHARS = 1_000;

function termsOf(text: string): { words: string[]; pairs: string[] } {
  const all = normalizeSearchText(text).split(" ").filter(Boolean);
  const pairs: string[] = [];
  for (let i = 0; i + 1 < all.length; i += 1) {
    const [first, second] = [all[i]!, all[i + 1]!];
    if (!STOPWORDS.has(first) || !STOPWORDS.has(second)) pairs.push(`${first} ${second}`);
  }
  return {
    words: [...new Set(all.filter((word) => !STOPWORDS.has(word)))],
    pairs: [...new Set(pairs)],
  };
}

/** Pairs of the page as a set ("vo so", "so sach"...). */
function pairSet(words: readonly string[]): Set<string> {
  const pairs = new Set<string>();
  for (let i = 0; i + 1 < words.length; i += 1) pairs.add(`${words[i]} ${words[i + 1]}`);
  return pairs;
}

/** The part of a long page around the first matched word, cut on spaces. */
function excerptOf(text: string, words: readonly string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= KEYWORD_EXCERPT_CHARS) return flat;
  const folded = normalizeSearchText(flat);
  // Folding drops accents and squeezes punctuation: positions line up closely enough
  // for an excerpt that starts ~200 characters before the match.
  const positions = words.map((word) => folded.indexOf(word)).filter((i) => i >= 0);
  const at = positions.length > 0 ? Math.min(...positions) : 0;
  const start = Math.max(0, flat.lastIndexOf(" ", Math.max(0, at - 200)));
  return `${start > 0 ? "…" : ""}${flat.slice(start, start + KEYWORD_EXCERPT_CHARS).trim()}…`;
}

/**
 * Pages scored against the question: a word in the page title counts 2, in the text or
 * the chapter title 1, a
 * consecutive pair of the question found in the page 2 more. Weak matches (under
 * `minScore`) are dropped: no passage is better than an unrelated one.
 */
export function keywordPassages(
  pages: readonly KeywordPage[],
  query: string,
  options: { limit: number; minScore?: number },
): KeywordHit[] {
  const { words, pairs } = termsOf(query);
  if (words.length === 0) return [];
  const minScore = options.minScore ?? 3;
  const hits: KeywordHit[] = [];
  for (const page of pages) {
    const titleWords = new Set(normalizeSearchText(page.title).split(" "));
    // The chapter title is shared by many pages: it counts like the text, not like the title.
    const chapterWords = new Set(normalizeSearchText(page.chapterTitle).split(" "));
    const textWords = normalizeSearchText(page.text).split(" ").filter(Boolean);
    if (textWords.length === 0) continue;
    const textSet = new Set(textWords);
    const textPairs = pairSet(textWords);
    let score = 0;
    for (const word of words) {
      score += titleWords.has(word) ? 2 : textSet.has(word) || chapterWords.has(word) ? 1 : 0;
    }
    for (const pair of pairs) if (textPairs.has(pair)) score += 2;
    if (score >= minScore) hits.push({ ...page, score, excerpt: excerptOf(page.text, words) });
  }
  return hits.sort((a, b) => b.score - a.score || a.number - b.number).slice(0, options.limit);
}
