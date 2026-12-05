import "server-only";

import { z } from "zod";

const serverEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  IDENTITY_SERVICE_URL: z.url(),
  PROGRAM_SERVICE_URL: z.url(),
  /** content-service: the member's avatar (ADR-0020). */
  CONTENT_SERVICE_URL: z.url(),
  /** HMAC key shared with the services for `/api/revalidate`; base64 of 32+ bytes. */
  REVALIDATE_SECRET: z.string().default(""),
  SERVICE_TOKEN_PRIVATE_JWK: z.string().min(2),
  GOOGLE_CLIENT_ID: z.string().default(""),
  GOOGLE_REDIRECT_URI: z.string().default(""),
  TURNSTILE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  TURNSTILE_SITE_KEY: z.string().default(""),
  TURNSTILE_SECRET_KEY: z.string().default(""),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cached: ServerEnv | null = null;

/**
 * Server-only configuration, parsed once on first use (not at import, so `next build`
 * does not need runtime secrets). Fails with variable NAMES only, never values.
 */
export function serverEnv(): ServerEnv {
  if (cached) return cached;
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`Invalid server environment: ${keys.join(", ")}`);
  }
  cached = parsed.data;
  return cached;
}

/** Google sign-in is offered only when both values are configured. */
export function googleSignInEnabled(): boolean {
  const env = serverEnv();
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_REDIRECT_URI);
}

/** Logged at start-up when `.env.local` (or the server env) overrides it. */
export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";

const laviagentEnvSchema = z.object({
  /** Which AIProvider answers (docs/07). Only "gemini" exists today. */
  LAVIAGENT_AI_PROVIDER: z.enum(["gemini", "lavieco"]).default("gemini"),
  /** "offline": fixed data only, no AI call (demo without network). */
  LAVIAGENT_DEMO_MODE: z.enum(["online", "offline"]).default("online"),
  /** Google AI Studio key. Server only; empty = offline mode. */
  GEMINI_API_KEY: z.string().default(""),
  /** Model names change over time: list them with GET …/v1beta/models (docs/07 §7). */
  GEMINI_MODEL: z.string().min(1).default(DEFAULT_GEMINI_MODEL),
  /**
   * Second model, tried once when GEMINI_MODEL fails with 429/5xx/timeout before its first
   * word (chat) or at all (analyze). Empty = no fallback. Usually a Flash-Lite model.
   */
  GEMINI_FALLBACK_MODEL: z.string().default(""),
  /**
   * How much the model "thinks" before answering, for chat and analyze. Lower is faster.
   * Gemini 2.5 takes a token budget (off = 0); later models a level, and some refuse
   * "minimal" (HTTP 400, logged with its status).
   */
  GEMINI_THINKING: z.enum(["off", "minimal", "low", "medium", "high"]).default("low"),
  /**
   * Pitch mode: every photo "is" a seashell (fixed analysis, no model call), chat stays
   * real. Only while presenting; must be false in production (docs/07 §4.4).
   */
  LAVIAGENT_DEMO_VO_SO: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export type LaviagentEnv = z.infer<typeof laviagentEnvSchema>;

let laviagentCached: LaviagentEnv | null = null;

/**
 * LaviAgent settings, parsed on their own: the demo must keep working (offline) even
 * where the service URLs of `serverEnv()` are not configured.
 */
export function laviagentEnv(): LaviagentEnv {
  if (laviagentCached) return laviagentCached;
  const parsed = laviagentEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`Invalid LaviAgent environment: ${keys.join(", ")}`);
  }
  laviagentCached = parsed.data;
  return laviagentCached;
}

const adminOriginSchema = z.url().transform((value) => new URL(value).origin);

/**
 * Origin of `admin`, where the event preview's "Làm mới" goes for a new token (D2).
 * Parsed on its own so the preview never depends on the other variables; `null` = no button.
 */
export function adminOrigin(): string | null {
  const parsed = adminOriginSchema.safeParse(process.env.ADMIN_APP_URL);
  return parsed.success ? parsed.data : null;
}
