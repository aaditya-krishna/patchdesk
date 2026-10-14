import type { PrismaClient } from "../db/generated/prisma/client";
import { setChunkEmbedding } from "../db/vectors";
import type { EmbeddingProvider } from "../embeddings";
import { CHUNKER_VERSION, chunkMarkdown } from "./chunk";
import { hashContent, type CorpusDocument } from "./corpus";

export interface IngestReport {
  documents: number;
  rechunked: number;
  unchanged: number;
  removed: number;
  chunks: number;
  embedded: number;
  embeddingModel: string | null;
}

const EMBED_BATCH = 16;

/** Hash of everything that determines a document's chunks. */
function ingestHash(document: CorpusDocument): string {
  return hashContent(`${CHUNKER_VERSION}\n${document.title}\n${document.content}`);
}

/**
 * Idempotently syncs the corpus into the database: unchanged documents are
 * skipped, changed ones are re-chunked, documents no longer in the corpus are
 * removed, and chunks missing an embedding from `embedder` are embedded.
 * With `embedder` null, only chunking and keyword search data are written.
 */
export async function ingestCorpus(
  db: PrismaClient,
  documents: readonly CorpusDocument[],
  embedder: EmbeddingProvider | null,
): Promise<IngestReport> {
  const report: IngestReport = {
    documents: documents.length,
    rechunked: 0,
    unchanged: 0,
    removed: 0,
    chunks: 0,
    embedded: 0,
    embeddingModel: embedder?.model ?? null,
  };

  for (const document of documents) {
    const hash = ingestHash(document);
    const existing = await db.knowledgeDocument.findUnique({
      where: { id: document.id },
      select: { contentHash: true },
    });
    if (existing?.contentHash === hash) {
      report.unchanged++;
      continue;
    }
    const chunks = chunkMarkdown(document.title, document.content);
    await db.$transaction(async (tx) => {
      const data = {
        kind: document.kind,
        title: document.title,
        sourcePath: document.sourcePath,
        content: document.content,
        contentHash: hash,
        synthetic: document.synthetic,
      };
      await tx.knowledgeDocument.upsert({
        where: { id: document.id },
        create: { id: document.id, ...data },
        update: data,
      });
      await tx.documentChunk.deleteMany({ where: { documentId: document.id } });
      await tx.documentChunk.createMany({
        data: chunks.map((chunk) => ({
          id: `${document.id}#${chunk.ordinal}`,
          documentId: document.id,
          ordinal: chunk.ordinal,
          content: chunk.content,
        })),
      });
    });
    report.rechunked++;
  }

  const removed = await db.knowledgeDocument.deleteMany({
    where: { id: { notIn: documents.map((document) => document.id) } },
  });
  report.removed = removed.count;
  report.chunks = await db.documentChunk.count();

  if (embedder) {
    const pending = await db.documentChunk.findMany({
      where: { OR: [{ embeddingModel: null }, { embeddingModel: { not: embedder.model } }] },
      select: { id: true, content: true },
      orderBy: { id: "asc" },
    });
    for (let start = 0; start < pending.length; start += EMBED_BATCH) {
      const batch = pending.slice(start, start + EMBED_BATCH);
      const vectors = await embedder.embed(batch.map((chunk) => chunk.content));
      for (const [index, chunk] of batch.entries()) {
        const vector = vectors[index];
        if (!vector || vector.length !== embedder.dimensions) {
          throw new Error(`Embedding for ${chunk.id} has the wrong shape`);
        }
        await setChunkEmbedding(db, chunk.id, vector, embedder.model);
      }
      report.embedded += batch.length;
    }
  }

  return report;
}
