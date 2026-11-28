// LaviAgent's passages of the published handbook (ADR-0031, docs/03 §5.1): the regular
// indexes of handbook_chunks, then its Atlas Vector Search index (same definition as
// search-indexes/handbook-chunks.json, checked by chunking.spec.ts). Idempotent. Never
// edit this file once it has run anywhere; add a new migration instead.
//
// A database without Atlas Search (local MongoDB) cannot hold the vector index: the
// migration goes on without it and LaviAgent uses keyword search. On Atlas, check the
// index is READY with `npm run handbook:rag -w @lavieco/content-service -- setup-index`
// (it also creates the index if this step could not), docs/runbooks/handbook-rag.md.

const VECTOR_INDEX = {
  name: "idx_handbook_chunks_embedding_vector",
  type: "vectorSearch",
  definition: {
    fields: [
      { type: "vector", path: "embedding", numDimensions: 768, similarity: "cosine" },
      { type: "filter", path: "accessLevel" },
    ],
  },
};
exports.VECTOR_INDEX = VECTOR_INDEX;

/** @param {import("mongodb").Db} db */
exports.up = async function up(db) {
  const chunks = db.collection("handbook_chunks");
  await chunks.createIndexes([
    {
      key: { pageKey: 1, chunkIndex: 1 },
      name: "idx_handbook_chunks_page_key_chunk_index_uq",
      unique: true,
    },
    { key: { revision: 1 }, name: "idx_handbook_chunks_revision" },
  ]);

  try {
    const existing = await chunks.listSearchIndexes(VECTOR_INDEX.name).toArray();
    if (existing.length === 0) await chunks.createSearchIndex(VECTOR_INDEX);
  } catch {
    // Not Atlas (or no search on this tier): the search route answers 503, web falls back.
  }
};
