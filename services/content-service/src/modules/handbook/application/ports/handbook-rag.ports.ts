import type { HandbookAccessLevel } from "@lavieco/shared/content";

import type { PlannedChunk } from "../../domain/chunking";

export const HANDBOOK_CHUNK_REPOSITORY = Symbol("HANDBOOK_CHUNK_REPOSITORY");
export const HANDBOOK_EMBEDDER = Symbol("HANDBOOK_EMBEDDER");

/** A passage to store: a fresh embedding when it changed, none to keep the stored one. */
export type ChunkWrite = PlannedChunk & { embedding?: number[] };

export type ChunkHit = {
  pageKey: string;
  pageNumber: number;
  chapterTitle: string;
  pageTitle: string;
  text: string;
  revision: number;
  score: number;
};

export type ChunkStats = {
  chunks: number;
  pages: number;
  revision: number | null;
  indexedAt: Date | null;
};

/** `handbook_chunks` (docs/03 §5.1, ADR-0031). Plain records out (S1). */
export interface HandbookChunkRepository {
  /** `pageKey#chunkIndex` → textHash of every stored passage. */
  hashes(): Promise<Map<string, string>>;
  /** Upserts by (pageKey, chunkIndex); a write without embedding keeps the stored one. */
  write(chunks: readonly ChunkWrite[]): Promise<void>;
  /** Removes every passage not of this version (pages taken out, shorter pages). */
  removeOtherRevisions(revision: number): Promise<number>;
  removeAll(): Promise<number>;
  stats(): Promise<ChunkStats>;
  /** Atlas Vector Search, best first. Throws where vector search is not available. */
  nearest(
    vector: readonly number[],
    options: { limit: number; candidates: number; accessLevels: readonly HandbookAccessLevel[] },
  ): Promise<ChunkHit[]>;
}

export type EmbedDocument = { title: string; text: string };

/** The embedding model. Same model and size for passages and questions (ADR-0031). */
export interface Embedder {
  readonly model: string;
  embedDocuments(documents: readonly EmbedDocument[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}
