import "server-only";

import type { PrismaClient } from "../db/generated/prisma/client";
import { getDb } from "../db/client";
import {
  keywordChunkSearch,
  semanticChunkSearch,
  type ChunkHit,
  type KnowledgeKindFilter,
} from "../db/vectors";
import { getEmbeddingProvider, type EmbeddingProvider } from "../embeddings";
import type { Env } from "../env";

export type RetrieverName = "keyword" | "semantic";

/** One retrieved source document, represented by its best-matching chunk. */
export interface RetrievedSource {
  /** Stable source ID, e.g. "resolved/RT-103". */
  sourceId: string;
  kind: "doc" | "resolved_ticket";
  title: string;
  chunkId: string;
  excerpt: string;
  score: number;
}

export interface Retriever {
  readonly name: RetrieverName;
  /** Human-readable description recorded with eval runs. */
  readonly description: string;
  /** `kind` restricts results to docs or resolved tickets; omitted means both. */
  search(query: string, limit: number, kind?: KnowledgeKindFilter): Promise<RetrievedSource[]>;
}

export const MAX_RETRIEVAL_LIMIT = 20;
/** Chunks fetched per requested source, so per-document dedupe still fills the limit. */
const OVERFETCH = 4;
const EXCERPT_CHARS = 600;
/** The embedding model truncates long input anyway; cap it explicitly so behavior is visible. */
const MAX_QUERY_CHARS = 2_000;

function clampLimit(limit: number): number {
  return Math.min(Math.max(Math.trunc(limit) || 1, 1), MAX_RETRIEVAL_LIMIT);
}

/** Keeps the highest-scoring chunk per document, preserving rank order. */
export function dedupeByDocument(hits: readonly ChunkHit[], limit: number): RetrievedSource[] {
  const seen = new Set<string>();
  const sources: RetrievedSource[] = [];
  for (const hit of hits) {
    if (seen.has(hit.documentId)) {
      continue;
    }
    seen.add(hit.documentId);
    sources.push({
      sourceId: hit.documentId,
      kind: hit.kind,
      title: hit.title,
      chunkId: hit.chunkId,
      excerpt:
        hit.content.length > EXCERPT_CHARS
          ? `${hit.content.slice(0, EXCERPT_CHARS)}...`
          : hit.content,
      score: Number(hit.score),
    });
    if (sources.length >= limit) {
      break;
    }
  }
  return sources;
}

export function createKeywordRetriever(db: PrismaClient = getDb()): Retriever {
  return {
    name: "keyword",
    description: "postgres-fts english, OR-ed lexemes, ts_rank_cd",
    async search(query, limit, kind = null) {
      const capped = clampLimit(limit);
      const hits = await keywordChunkSearch(
        db,
        query.slice(0, MAX_QUERY_CHARS),
        capped * OVERFETCH,
        kind,
      );
      return dedupeByDocument(hits, capped);
    },
  };
}

export function createSemanticRetriever(
  embedder: EmbeddingProvider,
  db: PrismaClient = getDb(),
): Retriever {
  return {
    name: "semantic",
    description: `pgvector cosine, ${embedder.model} (${embedder.dimensions}d)`,
    async search(query, limit, kind = null) {
      const capped = clampLimit(limit);
      const [vector] = await embedder.embed([query.slice(0, MAX_QUERY_CHARS)]);
      if (!vector) {
        throw new Error("Embedding provider returned no vector for the query");
      }
      const hits = await semanticChunkSearch(db, vector, embedder.model, capped * OVERFETCH, kind);
      return dedupeByDocument(hits, capped);
    },
  };
}

/**
 * The configured retriever, from PATCHDESK_RETRIEVER ("keyword" or
 * "semantic"). Returns null when unset: triage then runs without evidence and
 * must say so, rather than silently using a different retriever.
 */
export function getConfiguredRetriever(env: Env = process.env): Retriever | null {
  const choice = env["PATCHDESK_RETRIEVER"]?.trim();
  if (!choice) {
    return null;
  }
  if (choice === "keyword") {
    return createKeywordRetriever();
  }
  if (choice === "semantic") {
    const embedder = getEmbeddingProvider(env);
    if (!embedder) {
      throw new Error("PATCHDESK_RETRIEVER=semantic requires EMBEDDING_PROVIDER");
    }
    return createSemanticRetriever(embedder);
  }
  throw new Error(`Unknown PATCHDESK_RETRIEVER value: ${choice}`);
}

/** The retriever used for triage evidence. */
export const getTriageRetriever = getConfiguredRetriever;

/** The text used as a retrieval query for a ticket. */
export function ticketQuery(ticket: { title: string; body: string }): string {
  return `${ticket.title}\n\n${ticket.body}`;
}
