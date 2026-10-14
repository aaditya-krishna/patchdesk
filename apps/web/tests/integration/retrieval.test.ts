import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { disconnectDb, getDb } from "@/lib/db/client";
import { DB_EMBEDDING_DIMENSIONS, FixtureEmbeddingProvider } from "@/lib/embeddings";
import { hashContent, type CorpusDocument } from "@/lib/knowledge/corpus";
import { ingestCorpus } from "@/lib/knowledge/ingest";
import { createKeywordRetriever, createSemanticRetriever } from "@/lib/services/retrieval";

import { resetDb } from "./helpers";

// FIXTURE embeddings: deterministic bag-of-words vectors, used to test the SQL
// path (storage, model filtering, ordering), not retrieval quality.
const embedder = new FixtureEmbeddingProvider(DB_EMBEDDING_DIMENSIONS);

function doc(id: string, title: string, content: string): CorpusDocument {
  return {
    id,
    kind: id.startsWith("resolved/") ? "resolved_ticket" : "doc",
    title,
    sourcePath: `knowledge/${id}.md`,
    content,
    contentHash: hashContent(content),
    synthetic: true,
  };
}

const corpus = [
  doc("doc/filters", "Filters", "## Labels\n\nFilter the board by label to show matching tasks."),
  doc("doc/csv", "CSV export", "## Export\n\nExports quote commas and double quotes in fields."),
  doc(
    "resolved/RT-1",
    "RT-1: Bulk delete in filtered view",
    "## Root cause\n\nFiltered list positions were mapped onto the unfiltered task list.",
  ),
];

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  await disconnectDb();
});

describe("ingestCorpus", () => {
  it("chunks and embeds every document, recording the model and dimensions", async () => {
    const report = await ingestCorpus(getDb(), corpus, embedder);
    expect(report).toMatchObject({ documents: 3, rechunked: 3, unchanged: 0, removed: 0 });
    expect(report.embedded).toBe(report.chunks);
    const chunks = await getDb().documentChunk.findMany();
    expect(chunks.every((chunk) => chunk.embeddingModel === embedder.model)).toBe(true);
    expect(chunks.every((chunk) => chunk.embeddingDimensions === DB_EMBEDDING_DIMENSIONS)).toBe(
      true,
    );
  });

  it("is idempotent: a second run changes nothing", async () => {
    const report = await ingestCorpus(getDb(), corpus, embedder);
    expect(report).toMatchObject({ rechunked: 0, unchanged: 3, removed: 0, embedded: 0 });
  });

  it("removes documents that left the corpus", async () => {
    const report = await ingestCorpus(getDb(), corpus.slice(0, 2), embedder);
    expect(report.removed).toBe(1);
    expect(await getDb().knowledgeDocument.count()).toBe(2);
    await ingestCorpus(getDb(), corpus, embedder);
  });
});

describe("retrievers", () => {
  it("keyword retrieval ranks the matching document first with a stable source id", async () => {
    const results = await createKeywordRetriever(getDb()).search("export commas quotes", 5);
    expect(results[0]?.sourceId).toBe("doc/csv");
    expect(results[0]?.excerpt).toContain("commas");
  });

  it("keyword retrieval returns nothing when no lexeme matches", async () => {
    expect(await createKeywordRetriever(getDb()).search("zzzz qqqq", 5)).toEqual([]);
  });

  it("semantic retrieval orders by vector similarity and dedupes per document", async () => {
    const results = await createSemanticRetriever(embedder, getDb()).search(
      "bulk delete filtered view positions unfiltered list",
      5,
    );
    expect(results[0]?.sourceId).toBe("resolved/RT-1");
    expect(new Set(results.map((result) => result.sourceId)).size).toBe(results.length);
  });

  it("semantic retrieval ignores chunks embedded with a different model", async () => {
    const other = { ...embedder, model: "some-other-model", embed: embedder.embed.bind(embedder) };
    expect(await createSemanticRetriever(other, getDb()).search("filter", 5)).toEqual([]);
  });

  it("treats SQL metacharacters in the query as data", async () => {
    const hostile = `'); DROP TABLE "DocumentChunk"; -- \\ & | ! :* <->`;
    await expect(createKeywordRetriever(getDb()).search(hostile, 5)).resolves.toBeInstanceOf(Array);
    await expect(
      createSemanticRetriever(embedder, getDb()).search(hostile, 5),
    ).resolves.toBeInstanceOf(Array);
    expect(await getDb().documentChunk.count()).toBeGreaterThan(0);
  });

  it("caps the limit", async () => {
    const results = await createKeywordRetriever(getDb()).search("task", 10_000);
    expect(results.length).toBeLessThanOrEqual(20);
  });
});
