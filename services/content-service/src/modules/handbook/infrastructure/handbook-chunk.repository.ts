import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model, PipelineStage } from "mongoose";

import { HANDBOOK_RAG, type HandbookAccessLevel } from "@lavieco/shared/content";

import type {
  ChunkHit,
  ChunkStats,
  ChunkWrite,
  HandbookChunkRepository,
} from "../application/ports/handbook-rag.ports";
import { HANDBOOK_CHUNK_MODEL, HANDBOOK_CHUNKS_VECTOR_INDEX } from "./handbook-chunks.model";

type ChunkDoc = {
  pageKey: string;
  chunkIndex: number;
  pageNumber: number;
  chapterTitle: string;
  pageTitle: string;
  text: string;
  textHash: string;
  revision: number;
  updatedAt: Date;
};

/** `handbook_chunks` with Mongoose; vector search is an Atlas `$vectorSearch` stage. */
@Injectable()
export class MongoHandbookChunkRepository implements HandbookChunkRepository {
  constructor(@InjectModel(HANDBOOK_CHUNK_MODEL) private readonly model: Model<ChunkDoc>) {}

  async hashes(): Promise<Map<string, string>> {
    const docs = await this.model
      .find({}, { pageKey: 1, chunkIndex: 1, textHash: 1, _id: 0 })
      .lean<Pick<ChunkDoc, "pageKey" | "chunkIndex" | "textHash">[]>();
    return new Map(docs.map((doc) => [`${doc.pageKey}#${doc.chunkIndex}`, doc.textHash]));
  }

  async write(chunks: readonly ChunkWrite[]): Promise<void> {
    if (chunks.length === 0) return;
    await this.model.bulkWrite(
      chunks.map((chunk) => ({
        updateOne: {
          filter: { pageKey: chunk.pageKey, chunkIndex: chunk.chunkIndex },
          update: {
            $set: {
              pageNumber: chunk.pageNumber,
              chapterId: chunk.chapterId,
              chapterTitle: chunk.chapterTitle,
              pageTitle: chunk.pageTitle,
              revision: chunk.revision,
              accessLevel: chunk.accessLevel,
              text: chunk.text,
              textHash: chunk.textHash,
              // Unchanged passages keep their stored vector (no embedding in the write).
              ...(chunk.embedding
                ? {
                    embedding: chunk.embedding,
                    embeddingModel: chunk.embeddingModel,
                    dimensions: HANDBOOK_RAG.dimensions,
                  }
                : {}),
            },
            $setOnInsert: { schemaVersion: 1 },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  async removeOtherRevisions(revision: number): Promise<number> {
    const { deletedCount } = await this.model.deleteMany({ revision: { $ne: revision } });
    return deletedCount;
  }

  async removeAll(): Promise<number> {
    const { deletedCount } = await this.model.deleteMany({});
    return deletedCount;
  }

  async stats(): Promise<ChunkStats> {
    const [summary] = await this.model.aggregate<{
      chunks: number;
      pages: string[];
      revision: number;
      indexedAt: Date;
    }>([
      {
        $group: {
          _id: null,
          chunks: { $sum: 1 },
          pages: { $addToSet: "$pageKey" },
          revision: { $max: "$revision" },
          indexedAt: { $max: "$updatedAt" },
        },
      },
    ]);
    return summary
      ? {
          chunks: summary.chunks,
          pages: summary.pages.length,
          revision: summary.revision,
          indexedAt: summary.indexedAt,
        }
      : { chunks: 0, pages: 0, revision: null, indexedAt: null };
  }

  async nearest(
    vector: readonly number[],
    options: { limit: number; candidates: number; accessLevels: readonly HandbookAccessLevel[] },
  ): Promise<ChunkHit[]> {
    const pipeline: PipelineStage[] = [
      {
        $vectorSearch: {
          index: HANDBOOK_CHUNKS_VECTOR_INDEX,
          path: "embedding",
          queryVector: [...vector],
          numCandidates: options.candidates,
          limit: options.limit,
          filter: { accessLevel: { $in: [...options.accessLevels] } },
        },
      },
      {
        $project: {
          _id: 0,
          pageKey: 1,
          pageNumber: 1,
          chapterTitle: 1,
          pageTitle: 1,
          text: 1,
          revision: 1,
          score: { $meta: "vectorSearchScore" },
        },
      },
    ];
    return this.model.aggregate<ChunkHit>(pipeline);
  }
}
