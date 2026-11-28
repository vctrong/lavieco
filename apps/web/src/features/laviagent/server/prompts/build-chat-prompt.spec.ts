import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { staticData } = await import("../knowledge/catalog");
const { buildChatInstructions, stableInstructions } = await import("./build-chat-prompt");

describe("buildChatInstructions", () => {
  const { kits, ideas } = staticData();

  it("starts every prompt with the same stable prefix, so Gemini can cache it", () => {
    const about = buildChatInstructions({
      material: "shell",
      focusIdea: null,
      ideas: ideas.filter((idea) => idea.material === "shell"),
      kits,
      passages: [{ source: "Cẩm nang", text: "Vỏ sò cần làm sạch." }],
    });
    const other = buildChatInstructions({
      material: undefined,
      focusIdea: null,
      ideas: [],
      kits: [...kits].reverse(),
      passages: [],
    });
    const prefix = stableInstructions(kits);
    expect(about.startsWith(prefix)).toBe(true);
    expect(other.startsWith(prefix)).toBe(true);
    // Nothing about this question sits in the stable part.
    expect(prefix).not.toContain("Vỏ sò cần làm sạch.");
    expect(prefix).not.toContain("ĐÃ BIẾT");
  });

  it("lists the page tag of handbook passages, after the stable part", () => {
    const prompt = buildChatInstructions({
      material: undefined,
      focusIdea: null,
      ideas: [],
      kits,
      passages: [
        {
          source: "Cẩm nang, trang 12",
          text: "Phân loại rác tại nguồn.",
          page: { key: "abcd2345", number: 12, title: "Phân loại" },
        },
      ],
    });
    const line = prompt.split("\n").find((item) => item.includes("Phân loại rác"));
    expect(line).toContain("[[trang:abcd2345]]");
    expect(prompt.indexOf("Phân loại rác")).toBeGreaterThan(stableInstructions(kits).length);
  });
});
