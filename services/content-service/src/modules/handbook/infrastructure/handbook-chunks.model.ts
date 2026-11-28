import { MongooseModule } from "@nestjs/mongoose";
import { Schema } from "mongoose";

export const HANDBOOK_CHUNK_MODEL = "HandbookChunk";

/** Name of the Atlas Vector Search index (migrations/search-indexes/handbook-chunks.json). */
export const HANDBOOK_CHUNKS_VECTOR_INDEX = "idx_handbook_chunks_embedding_vector";

/**
 * `handbook_chunks` (docs/03 §5.1, ADR-0031): LaviAgent's passages of the PUBLISHED
 * handbook, one or a few per page, with their embedding. Derived data: rebuilt from
 * `handbook_versions` at any time (`npm run handbook:rag -- reindex --force`), never
 * edited by hand. Public text only, no personal data.
 */
export const handbookChunkSchema = new Schema(
  {
    schemaVersion: { type: Number, required: true, default: 1 },
    pageKey: { type: String, required: true },
    chunkIndex: { type: Number, required: true },
    pageNumber: { type: Number, required: true },
    chapterId: { type: String, required: true },
    chapterTitle: { type: String, default: "" },
    pageTitle: { type: String, default: "" },
    /** Number of the handbook version these passages come from. */
    revision: { type: Number, required: true },
    accessLevel: { type: String, required: true, enum: ["free", "member", "premium"] },
    text: { type: String, required: true },
    textHash: { type: String, required: true },
    embeddingModel: { type: String, required: true },
    dimensions: { type: Number, required: true },
    // 768 numbers: never loaded unless asked for (vector search reads the index).
    embedding: { type: [Number], required: true, select: false },
  },
  { collection: "handbook_chunks", timestamps: true },
);
handbookChunkSchema.index(
  { pageKey: 1, chunkIndex: 1 },
  { name: "idx_handbook_chunks_page_key_chunk_index_uq", unique: true },
);
handbookChunkSchema.index({ revision: 1 }, { name: "idx_handbook_chunks_revision" });

export const handbookChunkPersistence = MongooseModule.forFeature([
  { name: HANDBOOK_CHUNK_MODEL, schema: handbookChunkSchema },
]);
