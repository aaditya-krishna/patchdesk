import "server-only";

import type { PrismaClient } from "./generated/prisma/client";

/**
 * Raw SQL for pgvector and full-text search. Every value is passed as a bound
 * parameter through Prisma's tagged template; nothing is interpolated into
 * the SQL text (CLAUDE.md §11, §20).
 */

export interface ChunkHit {
  chunkId: string;
  documentId: string;
  title: string;
  kind: "doc" | "resolved_ticket";
  content: string;
  score: number;
}

/** pgvector text literal, e.g. "[0.1,0.2]". Rejects non-finite values. */
export function toVectorLiteral(vector: readonly number[]): string {
  if (!vector.every((value) => Number.isFinite(value))) {
    throw new Error("Embedding contains a non-finite value");
  }
  return `[${vector.join(",")}]`;
}

export async function setChunkEmbedding(
  db: PrismaClient,
  chunkId: string,
  vector: readonly number[],
  model: string,
): Promise<void> {
  const literal = toVectorLiteral(vector);
  await db.$executeRaw`
    UPDATE "DocumentChunk"
    SET "embedding" = ${literal}::vector,
        "embeddingModel" = ${model},
        "embeddingDimensions" = ${vector.length}
    WHERE "id" = ${chunkId}`;
}

/**
 * Cosine-similarity search over chunks embedded with `model`. Chunks embedded
 * with a different model are excluded, never compared across models.
 */
export type KnowledgeKindFilter = "doc" | "resolved_ticket" | null;

export async function semanticChunkSearch(
  db: PrismaClient,
  queryVector: readonly number[],
  model: string,
  limit: number,
  kind: KnowledgeKindFilter = null,
): Promise<ChunkHit[]> {
  const literal = toVectorLiteral(queryVector);
  return db.$queryRaw<ChunkHit[]>`
    SELECT c."id" AS "chunkId", c."documentId", d."title", d."kind"::text AS "kind", c."content",
           (1 - (c."embedding" <=> ${literal}::vector))::float8 AS "score"
    FROM "DocumentChunk" c
    JOIN "KnowledgeDocument" d ON d."id" = c."documentId"
    WHERE c."embedding" IS NOT NULL AND c."embeddingModel" = ${model}
      AND (${kind}::text IS NULL OR d."kind"::text = ${kind}::text)
    ORDER BY c."embedding" <=> ${literal}::vector, c."id"
    LIMIT ${limit}`;
}

/**
 * Keyword baseline: PostgreSQL full-text search. The query's lexemes are OR-ed
 * (plainto_tsquery ANDs them, which rarely matches a whole ticket), and
 * results are ranked with ts_rank_cd.
 */
export async function keywordChunkSearch(
  db: PrismaClient,
  query: string,
  limit: number,
  kind: KnowledgeKindFilter = null,
): Promise<ChunkHit[]> {
  return db.$queryRaw<ChunkHit[]>`
    WITH q AS (
      SELECT NULLIF(replace(plainto_tsquery('english', ${query})::text, ' & ', ' | '), '') AS text
    )
    SELECT c."id" AS "chunkId", c."documentId", d."title", d."kind"::text AS "kind", c."content",
           ts_rank_cd(to_tsvector('english', c."content"), to_tsquery('english', q.text))::float8 AS "score"
    FROM "DocumentChunk" c
    JOIN "KnowledgeDocument" d ON d."id" = c."documentId", q
    WHERE q.text IS NOT NULL
      AND to_tsvector('english', c."content") @@ to_tsquery('english', q.text)
      AND (${kind}::text IS NULL OR d."kind"::text = ${kind}::text)
    ORDER BY "score" DESC, c."id"
    LIMIT ${limit}`;
}
