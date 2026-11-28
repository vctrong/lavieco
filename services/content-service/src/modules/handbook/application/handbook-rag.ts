import type { OutboxPort, UnitOfWork } from "@lavieco/service-kit/ports";
import { DomainError } from "@lavieco/shared";
import {
  HANDBOOK_DEFAULT_SLUG,
  type HandbookIndexStatus,
  type HandbookPassageSearchResult,
  handbookPassageSearchRequestSchema,
  type HandbookPassageSearchRequest,
} from "@lavieco/shared/content";

import type { AuditTrail } from "../../audit";
import { chunkKey, chunksToEmbed, planChunks, selectPassages } from "../domain/chunking";
import type { EditorActor } from "./handbook-editor";
import { HANDBOOK_INDEX_JOB } from "./handbook-jobs";
import type { HandbookRepository } from "./ports/handbook-repository.port";
import type { ChunkWrite, Embedder, HandbookChunkRepository } from "./ports/handbook-rag.ports";

export { HANDBOOK_INDEX_JOB };

/** Passages per embedding request (the API takes up to 100). */
const EMBED_BATCH = 50;
/** Candidates scanned by Atlas for each result (its guide: 10–20× the limit). */
const CANDIDATES_PER_RESULT = 20;
/** Anonymous web visitors read the free book (BR-03): only those passages are searched. */
const PUBLIC_ACCESS_LEVELS = ["free"] as const;

export type IndexOutcome =
  | { status: "disabled" }
  | { status: "cleared"; removed: number }
  | { status: "indexed"; versionNumber: number; chunks: number; embedded: number; removed: number };

export type HandbookRagOptions = {
  /** Null when content-service has no embedding key: indexing and search are off. */
  embedder: Embedder | null;
  embeddingModel: string;
  minScore: number;
};

/**
 * LaviAgent's knowledge of the handbook (ADR-0031): passages of the published version
 * only (S3), embedded with one model for passages and questions, searched with Atlas
 * Vector Search. Web falls back to keyword search when this answers 503.
 */
export class HandbookRag {
  constructor(
    private readonly handbooks: HandbookRepository,
    private readonly chunks: HandbookChunkRepository,
    private readonly unitOfWork: UnitOfWork,
    private readonly outbox: OutboxPort,
    private readonly audit: AuditTrail,
    private readonly options: HandbookRagOptions,
  ) {}

  /**
   * Brings the passages in line with the published version. Only new or changed
   * passages are embedded (textHash); unchanged ones keep their vector and get the new
   * page number and revision. An unpublished book has no passages.
   */
  async reindex(force = false): Promise<IndexOutcome> {
    const { embedder } = this.options;
    if (!embedder) return { status: "disabled" };
    const handbook = await this.handbooks.findBySlug(HANDBOOK_DEFAULT_SLUG);
    const version = handbook?.publishedVersionId
      ? await this.handbooks.findVersion(handbook.publishedVersionId)
      : null;
    if (!handbook || !version) return { status: "cleared", removed: await this.chunks.removeAll() };

    const planned = planChunks(version, handbook.accessLevel, embedder.model);
    const changed = chunksToEmbed(planned, await this.chunks.hashes(), force);
    const vectors = new Map<string, number[]>();
    for (let i = 0; i < changed.length; i += EMBED_BATCH) {
      const batch = changed.slice(i, i + EMBED_BATCH);
      const embedded = await embedder.embedDocuments(
        batch.map((chunk) => ({ title: chunk.pageTitle, text: chunk.text })),
      );
      batch.forEach((chunk, j) => {
        const vector = embedded[j];
        if (vector) vectors.set(chunkKey(chunk), vector);
      });
    }
    const writes: ChunkWrite[] = planned.map((chunk) => {
      const embedding = vectors.get(chunkKey(chunk));
      return embedding ? { ...chunk, embedding } : chunk;
    });
    await this.chunks.write(writes);
    const removed = await this.chunks.removeOtherRevisions(version.number);
    return {
      status: "indexed",
      versionNumber: version.number,
      chunks: planned.length,
      embedded: vectors.size,
      removed,
    };
  }

  /** "Lập chỉ mục lại" (admin): re-embeds everything through the outbox, audited. */
  async requestRebuild(actor: EditorActor): Promise<void> {
    if (!this.options.embedder) throw new DomainError("handbook.search_unavailable");
    const handbook = await this.handbooks.findBySlug(HANDBOOK_DEFAULT_SLUG);
    if (!handbook?.publishedVersionId) throw new DomainError("handbook.not_published");
    const versionId = handbook.publishedVersionId;
    await this.unitOfWork.run(async (tx) => {
      await this.outbox.enqueue(tx, {
        type: HANDBOOK_INDEX_JOB,
        payload: { versionId, force: true },
      });
      await this.audit.record(
        tx,
        {
          action: "handbook.reindex",
          actor: { userId: actor.userId, roles: actor.roles },
          target: { type: "handbook_version", id: versionId },
          requestId: actor.requestId,
          meta: { model: this.options.embeddingModel },
        },
        new Date(),
      );
    });
  }

  async status(): Promise<HandbookIndexStatus> {
    const handbook = await this.handbooks.findBySlug(HANDBOOK_DEFAULT_SLUG);
    const published = handbook?.publishedVersionId
      ? await this.handbooks.findVersion(handbook.publishedVersionId)
      : null;
    const stats = await this.chunks.stats();
    return {
      enabled: this.options.embedder !== null,
      embeddingModel: this.options.embeddingModel,
      versionNumber: stats.revision,
      publishedVersionNumber: published?.number ?? null,
      pages: stats.pages,
      chunks: stats.chunks,
      indexedAt: stats.indexedAt?.toISOString() ?? null,
    };
  }

  /**
   * The passages closest to a LaviAgent question. Any failure of the embedding call or
   * of vector search (local MongoDB has none) is `handbook.search_unavailable`, which
   * web answers with its keyword fallback.
   */
  async search(request: HandbookPassageSearchRequest): Promise<HandbookPassageSearchResult> {
    const { embedder, minScore } = this.options;
    if (!embedder) throw new DomainError("handbook.search_unavailable");
    const { query, material, limit } = handbookPassageSearchRequestSchema.parse(request);
    let hits;
    try {
      const vector = await embedder.embedQuery(material ? `${query} (${material})` : query);
      // More than asked: hits under the threshold and second passages of a page are dropped.
      hits = await this.chunks.nearest(vector, {
        limit: limit * 2,
        candidates: limit * 2 * CANDIDATES_PER_RESULT,
        accessLevels: PUBLIC_ACCESS_LEVELS,
      });
    } catch {
      throw new DomainError("handbook.search_unavailable");
    }
    const passages = selectPassages(hits, minScore, limit);
    return {
      versionNumber: passages[0]?.revision ?? null,
      passages: passages.map((hit) => ({
        pageKey: hit.pageKey,
        pageNumber: hit.pageNumber,
        chapterTitle: hit.chapterTitle,
        pageTitle: hit.pageTitle,
        text: hit.text,
        score: hit.score,
      })),
    };
  }
}
