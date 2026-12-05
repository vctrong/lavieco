import { describe, expect, it } from "vitest";

import { tidyPdfText } from "./poppler";

describe("tidyPdfText", () => {
  it("folds spaces, keeps paragraphs and joins syllables split by the PDF", () => {
    expect(tidyPdfText("Lời mở đầu\f\n\n\n\nMột   chiế  c vỏ sò,\tmột nắ p chai  ")).toBe(
      "Lời mở đầu\n\nMột chiếc vỏ sò, một nắp chai",
    );
  });
});
