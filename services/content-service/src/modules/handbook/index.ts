export { HandbookModule, type HandbookModuleOptions } from "./handbook.module";
export { HandbookWorker, type HandbookWorkerOptions } from "./infrastructure/handbook-worker";
export {
  PdfInvalidError,
  PdfToolsMissingError,
  type PdfRenderer,
  type TextExtractor,
} from "./application/ports/import-ports";
export { HANDBOOK_EDITOR, HANDBOOK_IMPORTS, HANDBOOK_RAG_SERVICE } from "./handbook.tokens";
export type { HandbookRag, IndexOutcome } from "./application/handbook-rag";
export type { Embedder } from "./application/ports/handbook-rag.ports";
