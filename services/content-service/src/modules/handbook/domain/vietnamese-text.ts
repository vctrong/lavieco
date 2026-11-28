/**
 * Repairs a defect of text extracted from designed PDFs (pdftotext): after a vowel that
 * carries two marks (ế, ắ, ầ, ề, ộ, ướ…), the glyph is wider than its advance, so a space
 * is inserted before the rest of the syllable: "chiế c" for "chiếc", "nắ p" for "nắp",
 * "nhiề u" for "nhiều". Seen on the sample handbook (28/11/2026).
 *
 * Only a lone syllable ending (c, ch, m, n, ng, nh, p, t, i, o, u, y) right after such a
 * vowel is joined back, never a whole word: "ở nhà" stays as it is. Idempotent, so it is
 * safe on text that was already repaired or typed by hand.
 */

/** Precomposed vowels with a hat, breve or horn AND a tone mark, both cases. */
const DOUBLE_MARK_VOWELS = "ấầẩẫậắằẳẵặếềểễệốồổỗộớờởỡợứừửữựẤẦẨẪẬẮẰẲẴẶẾỀỂỄỆỐỒỔỖỘỚỜỞỠỢỨỪỬỮỰ";

const SPLIT_SYLLABLE = new RegExp(
  `([${DOUBLE_MARK_VOWELS}]) (ch|ng|nh|c|m|n|p|t|i|o|u|y)(?![\\p{L}\\p{M}])`,
  "giu",
);

export function repairSplitSyllables(text: string): string {
  // NFC first: a decomposed "ế" (e + two combining marks) must match like the composed one.
  return text.normalize("NFC").replace(SPLIT_SYLLABLE, "$1$2");
}
