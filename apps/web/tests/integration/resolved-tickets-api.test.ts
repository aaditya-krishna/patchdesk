import { ErrorResponseSchema, SearchResolvedTicketsResponseSchema } from "@patchdesk/shared";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/resolved-tickets/route";
import type { Actor } from "@/lib/auth/actor";
import { MCP_SERVICE_ACTOR } from "@/lib/auth/service-token";
import { getActor } from "@/lib/auth/session";
import { disconnectDb, getDb } from "@/lib/db/client";
import { hashContent, type CorpusDocument } from "@/lib/knowledge/corpus";
import { ingestCorpus } from "@/lib/knowledge/ingest";

import { resetDb } from "./helpers";

// MOCK: the session lookup only. Role enforcement stays real.
vi.mock("@/lib/auth/session", () => ({ getActor: vi.fn() }));
const mockedGetActor = vi.mocked(getActor);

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
  doc("doc/pagination", "Pagination", "## Pages\n\nPagination returns every task exactly once."),
  doc(
    "resolved/RT-9",
    "RT-9: Duplicate tasks across pages",
    "## Root cause\n\nUnstable pagination order.",
  ),
  doc("resolved/RT-10", "RT-10: Badge count", "## Root cause\n\nNotification badge cached."),
];

function search(query: string): Promise<Response> {
  return GET(new Request(`http://test/api/resolved-tickets?${query}`));
}

beforeAll(async () => {
  await resetDb();
  await ingestCorpus(getDb(), corpus, null);
});

beforeEach(() => {
  mockedGetActor.mockResolvedValue(MCP_SERVICE_ACTOR);
  vi.stubEnv("PATCHDESK_RETRIEVER", "keyword");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await disconnectDb();
});

describe("GET /api/resolved-tickets", () => {
  it("returns only resolved tickets, with stable IDs and source references", async () => {
    const response = await search("query=pagination%20pages%20tasks&limit=5");
    expect(response.status).toBe(200);
    const body = SearchResolvedTicketsResponseSchema.parse(await response.json());
    expect(body.retriever).toBe("keyword");
    expect(body.results.map((result) => result.sourceId)).toEqual(["resolved/RT-9"]);
    expect(body.results[0]?.sourceReference).toBe("knowledge/resolved/RT-9.md");
  });

  it("rejects a limit above the cap and unknown parameters", async () => {
    expect((await search("query=x&limit=50")).status).toBe(400);
    const unknown = await search("query=x&sql=select");
    expect(unknown.status).toBe(400);
    expect(ErrorResponseSchema.parse(await unknown.json()).error.code).toBe("validation_error");
  });

  it("requires a non-empty query", async () => {
    expect((await search("query=%20%20")).status).toBe(400);
  });

  it("returns 503 when retrieval is not configured, instead of substituting a retriever", async () => {
    vi.stubEnv("PATCHDESK_RETRIEVER", "");
    const response = await search("query=pagination");
    expect(response.status).toBe(503);
    expect(ErrorResponseSchema.parse(await response.json()).error.code).toBe("unavailable");
  });

  it("returns 401 for anonymous requests", async () => {
    mockedGetActor.mockResolvedValue(null as Actor | null);
    expect((await search("query=pagination")).status).toBe(401);
  });
});
