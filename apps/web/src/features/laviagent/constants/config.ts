/** LaviAgent limits and routes (docs/07). Shared by the client checks and the route handlers. */

export const LAVIAGENT_HREF = "/laviagent";

/** The landing section's glimpse of a scan (public/images/landing). Alt text is in text.ts. */
export const INTRO_IMAGE = "/images/landing/scan-rac-laviagent.webp";

/** `?hoi-thoai=<id>`: reopen a conversation (from history, or back from an idea page). */
export const CONVERSATION_PARAM = "hoi-thoai";
/** `?y-tuong=<id>`: start a conversation about an idea (idea page opened directly). */
export const IDEA_PARAM = "y-tuong";
/** `?vat-lieu=<material>`: start a conversation with that material's card. */
export const MATERIAL_PARAM = "vat-lieu";
/**
 * `?cam-nang=<page key>`: asked from a handbook page. Only the key travels; the chat
 * server loads the published page text itself (ADR-0029). `?goi-y=` is the question an
 * editor suggested on a hotspot, offered in the composer (never sent by itself).
 */
export const HANDBOOK_PAGE_PARAM = "cam-nang";
export const HANDBOOK_PROMPT_PARAM = "goi-y";
export const HANDBOOK_PAGE_KEY = /^[0-9a-hjkmnp-tv-z]{8}$/;

export const conversationHref = (conversationId: string) =>
  `${LAVIAGENT_HREF}?${CONVERSATION_PARAM}=${encodeURIComponent(conversationId)}`;

/** An idea guide; from a conversation it carries the way back to it. */
export const ideaHref = (id: string, conversationId?: string | null) =>
  `/laviagent/y-tuong/${id}${
    conversationId ? `?${CONVERSATION_PARAM}=${encodeURIComponent(conversationId)}` : ""
  }`;

/** "Hỏi LaviAgent về ý tưởng này": back to its conversation, or a new one about the idea. */
export const askAboutIdeaHref = (ideaId: string, conversationId?: string | null) =>
  conversationId
    ? conversationHref(conversationId)
    : `${LAVIAGENT_HREF}?${IDEA_PARAM}=${encodeURIComponent(ideaId)}`;

/** A handbook page in reading mode (same route as features/handbook, which we may not import). */
export const handbookPageHref = (key: string) => `/cam-nang/trang/${key}`;

export const ANALYZE_ENDPOINT = "/api/laviagent/analyze";
export const CHAT_ENDPOINT = "/api/laviagent/chat";

/** "Học trực tiếp tại workshop LAVIECO". */
export const WORKSHOP_HREF = "/chuong-trinh";

/** Before resizing: refuse obviously huge files early (a phone photo is 3–8 MB). */
export const MAX_SOURCE_IMAGE_BYTES = 20 * 1024 * 1024;
/** Long side after client resizing, then JPEG at RESIZE_QUALITY. */
export const RESIZE_MAX_SIDE = 1024;
export const RESIZE_QUALITY = 0.85;
/** What the server accepts after resizing (Caddy caps request bodies at 4 MB). */
export const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
/** Any image the device offers; the client converts it to JPEG and reports what it cannot read. */
export const ACCEPTED_IMAGE_TYPES = "image/*";

/** The client gives up and offers samples / manual choice after this (the server too). */
export const ANALYZE_TIMEOUT_MS = 8_000;
/** Below this the result is shown as "unknown" (manual picker). */
export const MIN_CONFIDENCE = 0.55;

/** Only this many recent messages go to the model. */
export const CHAT_HISTORY_LIMIT = 10;
export const CHAT_MESSAGE_MAX_CHARS = 500;
/** Messages per anonymous session per day, and per IP per hour (in-memory, demo). */
export const CHAT_SESSION_LIMIT = 20;
export const CHAT_SESSION_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CHAT_IP_LIMIT = 60;
export const CHAT_IP_WINDOW_MS = 60 * 60 * 1000;
export const ANALYZE_SESSION_LIMIT = 15;
export const ANALYZE_IP_LIMIT = 40;
export const ANALYZE_WINDOW_MS = 10 * 60 * 1000;
/** No first word from the model by then: it is stuck, give up (separate from the total). */
export const CHAT_FIRST_CHUNK_TIMEOUT_MS = 15_000;
export const CHAT_TIMEOUT_MS = 30_000;
/**
 * With GEMINI_FALLBACK_MODEL set, the first model gets this long (inside the timeouts
 * above) for its first word, or for the whole photo analysis; then the fallback answers.
 */
export const CHAT_PRIMARY_FIRST_CHUNK_MS = 8_000;
export const ANALYZE_PRIMARY_DEADLINE_MS = 5_000;
/**
 * Word-by-word release of the stream (~30 words/s). Gemini Flash writes a whole answer in
 * about a second once it has thought (measured 28/11/2026), so at 15 ms the answer looked
 * printed at once; 30 ms reads as typing and a 150-word answer still lands in ~5 s.
 */
export const CHAT_SMOOTH_DELAY_MS = 30;
/** The "LaviAgent đang…" status line changes wording after these waits. */
export const STATUS_LINE_STEPS_MS = [3_000, 8_000] as const;
/**
 * Handbook passages per answer (ADR-0031), and how long the chat waits for the semantic
 * search before using keyword search instead.
 */
export const HANDBOOK_PASSAGES_MAX = 4;
export const HANDBOOK_SEARCH_TIMEOUT_MS = 1_500;
/** Passages of the static catalogue (material, ideas) per answer, as before RAG. */
export const STATIC_PASSAGES_MAX = 4;
/** Within this distance of the bottom, new words keep the thread scrolled down. */
export const NEAR_BOTTOM_PX = 80;
/**
 * The scan animation stays at least this long (plus up to the jitter), even when the
 * answer is instant (pitch mode, docs/07 §4.4): a result that pops up looks fake.
 */
export const ANALYZE_MIN_DISPLAY_MS = 2_500;
export const ANALYZE_MIN_DISPLAY_JITTER_MS = 1_000;

/** Pages where the floating button would cover a primary action (checkout, tickets). */
export const FAB_HIDDEN_PREFIXES: readonly string[] = [
  LAVIAGENT_HREF,
  "/chuong-trinh/thanh-toan",
  "/ve/",
  "/tra-cuu-ve",
  "/dang-nhap",
  "/dang-ky",
  "/quen-mat-khau",
];
/** `/chuong-trinh/<slug>/dang-ky` (booking form). */
export const FAB_HIDDEN_SUFFIXES: readonly string[] = ["/dang-ky"];
