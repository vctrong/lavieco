import "server-only";

import { staticData } from "../knowledge/catalog";
import type { ChatKnowledge, ContextPassage } from "../knowledge/knowledge-source";
import { ideaPassage } from "../knowledge/static-knowledge-source";
import { CHAT_SYSTEM_PROMPT } from "./system-prompt";

const formatVnd = (value: number) => `${value.toLocaleString("vi-VN")} đ`;

/**
 * The part of the instructions that never changes between requests: persona, rules and
 * the KIT list. It goes first so Gemini's implicit prompt cache can reuse it (a cache
 * hit needs an identical prefix); everything about this question goes after it.
 */
export function stableInstructions(kits: ChatKnowledge["kits"]): string {
  const lines = [
    "",
    "# KIT của LAVIECO (danh sách duy nhất được phép giới thiệu)",
    ...[...kits]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(
        (kit) =>
          `- id ${kit.id}: ${kit.name}, giá tham khảo ${formatVnd(kit.price)}. ${kit.summary} Gồm: ${kit.contents.join(", ")}.`,
      ),
  ];
  return CHAT_SYSTEM_PROMPT + lines.join("\n");
}

/** A handbook passage carries its page, so the model can cite it and add `[[trang:<key>]]`. */
function passageLine(passage: ContextPassage): string {
  const page = passage.page ? ` (thẻ trang: [[trang:${passage.page.key}]])` : "";
  return `- [${passage.source}]${page} ${passage.text}`;
}

/**
 * System prompt + the context block. History is not part of the instructions: the
 * provider passes it as messages (last 10 only, see chat-handler.ts).
 */
export function buildChatInstructions(knowledge: ChatKnowledge): string {
  const lines: string[] = [
    "",
    "",
    "# NGỮ CẢNH (dữ liệu của LAVIECO cho câu hỏi này, chỉ dùng thông tin này cho ý tưởng, KIT và Cẩm nang)",
  ];

  const material = staticData().materials.find((item) => item.id === knowledge.material);
  lines.push(
    material
      ? // The visitor already showed or chose it: never ask again whether they have one.
        `Chất liệu của người dùng ĐÃ BIẾT: ${material.name} (${material.id}), được nhận diện từ ảnh hoặc do người dùng chọn. Coi như họ đang có món đồ này; trả lời thẳng cho chất liệu này, KHÔNG hỏi lại họ có món đồ gì hay là chất liệu gì.`
      : 'Chưa biết chất liệu. Nếu tin nhắn của người dùng nhắc tới món đồ (ví dụ "lon bia" là lon nhôm, "hộp sữa" là hộp giấy), tự suy ra chất liệu và gợi ý ngay; chỉ hỏi lại khi thật sự không đoán được.',
  );
  if (knowledge.focusIdea) {
    lines.push(`Ý tưởng đang mở: ${knowledge.focusIdea.id}.`);
  }

  if (knowledge.ideas.length > 0) {
    lines.push("", "## Ý tưởng liên quan");
    for (const idea of knowledge.ideas) {
      const passage = ideaPassage(idea);
      lines.push(`- id ${idea.id}${idea.kitId ? ` (KIT: ${idea.kitId})` : ""}: ${passage.text}`);
    }
  }

  const extra = knowledge.passages.filter(
    (passage) => !knowledge.ideas.some((idea) => passage.source === `Ý tưởng: ${idea.id}`),
  );
  if (extra.length > 0) {
    lines.push("", "## Tư liệu tham khảo");
    for (const passage of extra) lines.push(passageLine(passage));
  }

  return stableInstructions(knowledge.kits) + lines.join("\n");
}
