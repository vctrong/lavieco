import { describe, expect, it } from "vitest";

import { repairSplitSyllables } from "./vietnamese-text";

describe("repairSplitSyllables", () => {
  it("joins the syllable endings pdftotext split off (sample handbook)", () => {
    expect(
      repairSplitSyllables(
        "Có bao giờ bạn nhìn một chiế c vỏ sò, một nắ p chai và tự hỏi. Trong cuố n sổ nhỏ này",
      ),
    ).toBe("Có bao giờ bạn nhìn một chiếc vỏ sò, một nắp chai và tự hỏi. Trong cuốn sổ nhỏ này");
    expect(repairSplitSyllables("khám phá cách biế n và nhiề u món đồ xinh xắ n")).toBe(
      "khám phá cách biến và nhiều món đồ xinh xắn",
    );
    expect(repairSplitSyllables("Bạn không cầ n giỏi, kiên nhẫ n.")).toBe(
      "Bạn không cần giỏi, kiên nhẫn.",
    );
    expect(repairSplitSyllables("con đườ ng, nướ c, TIẾ NG")).toBe("con đường, nước, TIẾNG");
  });

  it("never joins a whole following word", () => {
    const text = "Mẹ ở nhà, chị ấy đi chợ, cố gắng lên, một số người";
    expect(repairSplitSyllables(text)).toBe(text);
  });

  it("leaves single-mark vowels alone and is idempotent", () => {
    expect(repairSplitSyllables("cá c")).toBe("cá c");
    const once = repairSplitSyllables("chiế c nắ p");
    expect(repairSplitSyllables(once)).toBe(once);
  });

  it("repairs decomposed (NFD) text too", () => {
    expect(repairSplitSyllables("chiế c".normalize("NFD"))).toBe("chiếc");
  });
});
