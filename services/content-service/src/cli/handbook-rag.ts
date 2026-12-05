import "reflect-metadata";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { NestFactory } from "@nestjs/core";
import { getConnectionToken } from "@nestjs/mongoose";
import type { Connection } from "mongoose";
import { z } from "zod";

import { createLogger } from "@lavieco/observability";
import { NestLoggerAdapter } from "@lavieco/service-kit";

import { AppModule } from "../app.module";
import { loadContentEnv } from "../config/env";
import { HANDBOOK_RAG_SERVICE, type HandbookRag } from "../modules/handbook";
import { MIGRATIONS_DIR } from "./migrate";

/**
 * `npm run handbook:rag -w @lavieco/content-service -- <command>` (ADR-0031,
 * docs/runbooks/handbook-rag.md):
 *
 * - `setup-index`      creates the Atlas Vector Search index if missing, prints its state
 * - `reindex [--force]` (re)builds the passages of the published handbook (backfill)
 * - `stats`            published pages, characters, passages, index state
 * - `eval [file]`      recall@5 and MRR of the questions in src/test/eval/handbook-rag.eval.json
 *
 * Runs the real module graph without its background workers. Prints counts, scores and
 * page keys only: the handbook is public text, no personal data is involved.
 */

const evalSchema = z.object({
  questions: z.array(
    z.object({
      question: z.string().min(1),
      material: z.string().optional(),
      /** Page keys a good answer should draw on; empty = not labelled yet, skipped. */
      expected: z.array(z.string()),
    }),
  ),
});

const DEFAULT_EVAL = resolve(__dirname, "../test/eval/handbook-rag.eval.json");
const SEARCH_INDEX = resolve(MIGRATIONS_DIR, "search-indexes/handbook-chunks.json");

const out = (line = "") => process.stdout.write(`${line}\n`);

async function main() {
  const [command = "stats", ...args] = process.argv.slice(2);
  const env = loadContentEnv();
  const logger = createLogger({ service: "content-service", level: "warn" });
  const app = await NestFactory.createApplicationContext(
    AppModule.forRoot(env, {
      logger,
      outbox: { runWorker: false },
      runMediaSweeper: false,
      runHandbookWorker: false,
    }),
    { logger: new NestLoggerAdapter(logger) },
  );
  try {
    const rag = app.get<HandbookRag>(HANDBOOK_RAG_SERVICE);
    const db = app.get<Connection>(getConnectionToken()).db;
    if (!db) throw new Error("no database connection");
    if (command === "setup-index") await setupIndex(db);
    else if (command === "reindex") await reindex(rag, args.includes("--force"));
    else if (command === "stats") await stats(rag, db);
    else if (command === "eval") await runEval(rag, args[0] ? resolve(args[0]) : DEFAULT_EVAL);
    else throw new Error(`unknown command ${command}`);
  } finally {
    await app.close();
  }
}

type Db = NonNullable<Connection["db"]>;

async function setupIndex(db: Db) {
  const spec = JSON.parse(readFileSync(SEARCH_INDEX, "utf8")) as {
    collection: string;
    name: string;
    type: string;
    definition: Record<string, unknown>;
  };
  const collections = await db.listCollections({ name: spec.collection }).toArray();
  if (collections.length === 0) await db.createCollection(spec.collection);
  const chunks = db.collection(spec.collection);
  const existing = await chunks.listSearchIndexes(spec.name).toArray();
  if (existing.length === 0) {
    await chunks.createSearchIndex({
      name: spec.name,
      type: spec.type,
      definition: spec.definition,
    });
    out(`created ${spec.name}; Atlas builds it in the background`);
  }
  for (const index of (await chunks.listSearchIndexes(spec.name).toArray()) as {
    name?: unknown;
    status?: unknown;
    queryable?: unknown;
  }[]) {
    out(`${String(index.name)}: ${String(index.status)} (queryable: ${String(index.queryable)})`);
  }
}

async function reindex(rag: HandbookRag, force: boolean) {
  const outcome = await rag.reindex(force);
  out(JSON.stringify(outcome));
}

async function stats(rag: HandbookRag, db: Db) {
  const status = await rag.status();
  out(`index: ${JSON.stringify(status)}`);
  const handbook = await db
    .collection("handbooks")
    .findOne({}, { projection: { publishedVersionId: 1 } });
  if (!handbook?.publishedVersionId) {
    out("no published handbook");
    return;
  }
  const version = await db
    .collection("handbook_versions")
    .findOne(
      { _id: handbook.publishedVersionId },
      { projection: { number: 1, "pages.key": 1, "pages.title": 1, "pages.text": 1 } },
    );
  const pages =
    (version?.pages as { key?: string; title?: string; text?: string }[] | undefined) ?? [];
  const chars = pages.map((page) => (page.text ?? "").replace(/\s+/g, " ").trim().length);
  const total = chars.reduce((sum, value) => sum + value, 0);
  out(`published version ${String(version?.number)}: ${pages.length} pages`);
  out(`text: ${total} characters, ${chars.filter((value) => value > 0).length} pages with text`);
  out(
    `longest page: ${Math.max(0, ...chars)} characters, average ${Math.round(total / Math.max(1, pages.length))}`,
  );
  // Vietnamese runs at roughly 3–4 characters per token in Gemini's tokenizer.
  out(
    `embedding input: about ${Math.round(total / 4)}–${Math.round(total / 3)} tokens per full index`,
  );
  // Page keys and titles, to label the eval questions (public text, no personal data).
  out("pages (number · key · title · characters):");
  pages.forEach((page, index) =>
    out(`  ${index + 1} · ${page.key ?? "?"} · ${page.title ?? ""} · ${chars[index] ?? 0}`),
  );
}

async function runEval(rag: HandbookRag, file: string) {
  const { questions } = evalSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  const labelled = questions.filter((item) => item.expected.length > 0);
  out(`${labelled.length} labelled of ${questions.length} questions (${file})`);
  let hits = 0;
  let reciprocal = 0;
  const correctScores: number[] = [];
  for (const item of labelled) {
    const { passages } = await rag.search({
      query: item.question,
      ...(item.material ? { material: item.material } : {}),
      limit: 5,
    });
    const rank = passages.findIndex((passage) => item.expected.includes(passage.pageKey));
    if (rank >= 0) {
      hits += 1;
      reciprocal += 1 / (rank + 1);
      correctScores.push(passages[rank]!.score);
    }
    const top = passages.map((p) => `${p.pageKey}@${p.score.toFixed(3)}`).join(" ");
    out(`${rank >= 0 ? "HIT " : "MISS"} #${rank + 1 || "-"} ${item.question} → ${top || "(none)"}`);
  }
  const n = Math.max(1, labelled.length);
  out();
  out(`recall@5: ${(hits / n).toFixed(2)} (${hits}/${labelled.length})`);
  out(`MRR: ${(reciprocal / n).toFixed(2)}`);
  if (correctScores.length > 0) {
    out(`lowest score of a correct passage: ${Math.min(...correctScores).toFixed(3)}`);
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `handbook:rag failed: ${error instanceof Error ? `${error.name}: ${error.message}` : "unknown"}\n`,
  );
  process.exitCode = 1;
});
