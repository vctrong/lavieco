import "server-only";

import { HANDBOOK_PASSAGES_MAX, STATIC_PASSAGES_MAX } from "../../constants/config";
import type { Idea, Kit, MaterialId } from "../../types";
import { HandbookKnowledgeSource } from "./handbook-knowledge-source";
import type { ContextPassage, KnowledgeSource } from "./knowledge-source";
import { StaticKnowledgeSource } from "./static-knowledge-source";

/** A source and how many of its passages one answer may carry. */
export type CappedSource = { source: KnowledgeSource; maxPassages: number };

/**
 * Several sources behind one interface. Lookups take the first source that knows the
 * id; context passages are concatenated in source order (static first), each source
 * within its own cap, so a long handbook answer never pushes the material out.
 */
export class CompositeKnowledgeSource implements KnowledgeSource {
  private readonly sources: readonly KnowledgeSource[];

  constructor(private readonly capped: readonly CappedSource[]) {
    this.sources = capped.map((item) => item.source);
  }

  async getIdeasByMaterial(material: MaterialId): Promise<Idea[]> {
    const lists = await Promise.all(this.sources.map((s) => s.getIdeasByMaterial(material)));
    return dedupe(lists.flat());
  }

  async getIdea(id: string): Promise<Idea | null> {
    for (const source of this.sources) {
      const idea = await source.getIdea(id);
      if (idea) return idea;
    }
    return null;
  }

  async getKits(): Promise<Kit[]> {
    const lists = await Promise.all(this.sources.map((s) => s.getKits()));
    return dedupe(lists.flat());
  }

  async getKit(id: string): Promise<Kit | null> {
    for (const source of this.sources) {
      const kit = await source.getKit(id);
      if (kit) return kit;
    }
    return null;
  }

  async searchContext(query: string, material: MaterialId | undefined): Promise<ContextPassage[]> {
    const lists = await Promise.all(
      this.capped.map(async ({ source, maxPassages }) =>
        (await source.searchContext(query, material)).slice(0, maxPassages),
      ),
    );
    return lists.flat();
  }
}

function dedupe<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => !seen.has(item.id) && seen.add(item.id));
}

let instance: KnowledgeSource | null = null;

/** The knowledge LaviAgent uses: the fixed catalogue, then the handbook (ADR-0031). */
export function knowledgeSource(): KnowledgeSource {
  instance ??= new CompositeKnowledgeSource([
    { source: new StaticKnowledgeSource(), maxPassages: STATIC_PASSAGES_MAX },
    { source: new HandbookKnowledgeSource(), maxPassages: HANDBOOK_PASSAGES_MAX },
  ]);
  return instance;
}
