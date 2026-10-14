import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { DB_EMBEDDING_DIMENSIONS, FixtureEmbeddingProvider } from "@/lib/embeddings";
import { EmbeddingConfigError, getEmbeddingProvider } from "@/lib/embeddings";
import { toVectorLiteral } from "@/lib/db/vectors";
import { chunkMarkdown } from "@/lib/knowledge/chunk";
import { loadCorpus, parseFrontmatter } from "@/lib/knowledge/corpus";
import { dedupeByDocument } from "@/lib/services/retrieval";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

describe("parseFrontmatter", () => {
  it("parses strings, booleans, and lists, keeping colons in values", () => {
    const { data, body } = parseFrontmatter(
      "---\nid: resolved/RT-1\ntitle: RT-1: Thing: broke\nsynthetic: true\nrelated: [doc/a, doc/b]\n---\n\n# Body\n",
    );
    expect(data).toEqual({
      id: "resolved/RT-1",
      title: "RT-1: Thing: broke",
      synthetic: true,
      related: ["doc/a", "doc/b"],
    });
    expect(body).toBe("# Body");
  });

  it("rejects a file without frontmatter", () => {
    expect(() => parseFrontmatter("# no frontmatter")).toThrow();
  });
});

describe("chunkMarkdown", () => {
  it("splits on sections and prefixes each chunk with the title and heading", () => {
    const chunks = chunkMarkdown(
      "Doc",
      "# Doc\n\nIntro text.\n\n## Part A\n\nAlpha.\n\n## Part B\n\nBeta.",
    );
    expect(chunks.map((chunk) => chunk.content)).toEqual([
      "Doc\n\nIntro text.",
      "Doc - Part A\n\nAlpha.",
      "Doc - Part B\n\nBeta.",
    ]);
    expect(chunks.map((chunk) => chunk.ordinal)).toEqual([0, 1, 2]);
  });

  it("keeps every chunk within the size limit and loses no words", () => {
    const words = Array.from({ length: 600 }, (_, index) => `word${index}`);
    const chunks = chunkMarkdown("Long", `## S\n\n${words.join(" ")}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(900);
    }
    const joined = chunks.map((chunk) => chunk.content.replace("Long - S\n\n", "")).join(" ");
    expect(joined.split(/\s+/)).toEqual(words);
  });

  it("is deterministic", () => {
    const text = "## A\n\nOne.\n\nTwo.\n\n## B\n\nThree.";
    expect(chunkMarkdown("T", text)).toEqual(chunkMarkdown("T", text));
  });
});

describe("the real corpus", () => {
  it("loads with valid, unique, synthetic-labeled documents", async () => {
    const documents = await loadCorpus(path.join(repoRoot, "knowledge"), repoRoot);
    expect(documents.length).toBeGreaterThanOrEqual(20);
    expect(documents.every((document) => document.synthetic)).toBe(true);
    expect(new Set(documents.map((document) => document.id)).size).toBe(documents.length);
    expect(documents.every((document) => !document.sourcePath.includes("\\"))).toBe(true);
  });
});

describe("dedupeByDocument", () => {
  const hit = (chunkId: string, documentId: string, score: number) => ({
    chunkId,
    documentId,
    title: documentId,
    kind: "doc" as const,
    content: "x".repeat(700),
    score,
  });

  it("keeps the first (best) chunk per document, in order, up to the limit", () => {
    const sources = dedupeByDocument(
      [hit("a#0", "a", 0.9), hit("a#1", "a", 0.8), hit("b#0", "b", 0.7), hit("c#0", "c", 0.6)],
      2,
    );
    expect(sources.map((source) => source.chunkId)).toEqual(["a#0", "b#0"]);
    expect(sources[0]?.excerpt.length).toBe(603);
  });
});

describe("embedding configuration", () => {
  it("is disabled when unset rather than silently substituted", () => {
    expect(getEmbeddingProvider({})).toBeNull();
  });

  it("refuses dimensions that do not match the database column", () => {
    expect(() =>
      getEmbeddingProvider({ EMBEDDING_PROVIDER: "local", EMBEDDING_DIMENSIONS: "1536" }),
    ).toThrow(EmbeddingConfigError);
  });

  it("refuses unknown providers", () => {
    expect(() => getEmbeddingProvider({ EMBEDDING_PROVIDER: "openai" })).toThrow(
      EmbeddingConfigError,
    );
  });

  it("FIXTURE provider returns deterministic unit vectors of the column size", async () => {
    const provider = new FixtureEmbeddingProvider(DB_EMBEDDING_DIMENSIONS);
    const [a, b] = await provider.embed(["filter tasks", "filter tasks"]);
    expect(a).toEqual(b);
    expect(a).toHaveLength(DB_EMBEDDING_DIMENSIONS);
    const norm = Math.sqrt((a ?? []).reduce((sum, value) => sum + value * value, 0));
    expect(norm).toBeCloseTo(1, 6);
  });
});

describe("toVectorLiteral", () => {
  it("formats finite vectors and rejects NaN or Infinity", () => {
    expect(toVectorLiteral([0.5, -1, 2])).toBe("[0.5,-1,2]");
    expect(() => toVectorLiteral([0, Number.NaN])).toThrow();
    expect(() => toVectorLiteral([Number.POSITIVE_INFINITY])).toThrow();
  });
});
