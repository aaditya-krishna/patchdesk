import { EvalRunResponseSchema, EvalRunsResponseSchema } from "@patchdesk/shared";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getOne } from "@/app/api/evals/[id]/route";
import { GET as list } from "@/app/api/evals/route";
import { MCP_SERVICE_ACTOR } from "@/lib/auth/service-token";
import { getActor } from "@/lib/auth/session";
import { disconnectDb, getDb } from "@/lib/db/client";

import { resetDb } from "./helpers";

// MOCK: the session lookup only. Role enforcement stays real.
vi.mock("@/lib/auth/session", () => ({ getActor: vi.fn() }));
const mockedGetActor = vi.mocked(getActor);

const HASH = "a".repeat(64);

function one(id: string): Promise<Response> {
  return getOne(new Request(`http://test/api/evals/${id}`), { params: Promise.resolve({ id }) });
}

beforeEach(async () => {
  await resetDb();
  mockedGetActor.mockResolvedValue(MCP_SERVICE_ACTOR);
});

afterAll(async () => {
  await disconnectDb();
});

describe("evals API", () => {
  it("returns metrics, labels fixtures, and lists the newest first", async () => {
    const db = getDb();
    await db.evalRun.create({
      data: {
        split: "dev",
        datasetSize: 30,
        datasetHash: HASH,
        startedAt: new Date("2026-01-01T00:00:00Z"),
        finishedAt: new Date("2026-01-01T00:01:00Z"),
        config: { label: "baseline", triage: { adapter: "fixture", model: "fixture-rules-v1" } },
        summary: {
          retrieval: [{ retriever: "keyword", recallAt5: 0.5, hitAt5: 1, mrr: 0.75 }],
          triage: { accuracy: 0.4, failures: 0, latencyMsP50: 3, estimatedCostUsd: 0 },
        },
      },
    });
    await db.evalCase.create({
      data: { id: "EV-001", split: "dev", synthetic: true, data: { title: "secret label" } },
    });
    const patch = await db.evalRun.create({
      data: {
        split: "patch",
        datasetSize: 1,
        datasetHash: HASH,
        finishedAt: new Date(),
        config: { label: "agent", runner: "claude" },
        summary: {
          patch: [
            {
              variant: "full",
              cases: 1,
              expectedResults: 1,
              meanSeconds: 61.5,
              totalCostUsd: null,
              models: ["claude-opus-5-5"],
            },
          ],
        },
        results: {
          create: { caseId: "EV-001", component: "patch:full", output: {}, metrics: { ok: true } },
        },
      },
    });

    const { evalRuns } = EvalRunsResponseSchema.parse(await (await list()).json());
    expect(evalRuns.map((run) => [run.label, run.fixture])).toEqual([
      ["agent", false],
      ["baseline", true],
    ]);
    expect(evalRuns[1]?.metrics).toContainEqual({
      component: "retrieval: keyword",
      name: "Recall@5",
      value: 0.5,
      unit: "ratio",
    });
    // A cost nobody measured stays unknown. It must not turn into $0.
    expect(evalRuns[0]?.metrics.find((item) => item.name === "Total cost")?.value).toBeNull();

    const response = await one(patch.id);
    const text = await response.text();
    expect(text).not.toContain("secret label");
    const { evalRun } = EvalRunResponseSchema.parse(JSON.parse(text));
    expect(evalRun.models).toEqual(["claude-opus-5-5"]);
    expect(evalRun.results).toEqual([
      { caseId: "EV-001", component: "patch:full", metrics: { ok: true } },
    ]);
  });

  it("says when a run did not finish or a part did not run", async () => {
    const base = { split: "dev", datasetSize: 1, datasetHash: HASH, config: {} };
    await getDb().evalRun.create({ data: { ...base, startedAt: new Date("2026-01-01") } });
    await getDb().evalRun.create({
      data: { ...base, summary: { retrieval: [], triage: { notRun: true, reason: "no key" } } },
    });
    const { evalRuns } = EvalRunsResponseSchema.parse(await (await list()).json());
    expect(evalRuns[0]?.notRun).toEqual(["triage: no key"]);
    expect(evalRuns[1]?.notRun).toEqual(["The eval command stopped before it finished."]);
    expect(evalRuns.flatMap((run) => run.metrics)).toEqual([]);
  });

  it("returns 404 for unknown and malformed IDs, and 401 when anonymous", async () => {
    expect((await one("00000000-0000-4000-8000-00000000abcd")).status).toBe(404);
    expect((await one("not-a-uuid")).status).toBe(404);
    mockedGetActor.mockResolvedValue(null);
    expect((await list()).status).toBe(401);
    expect((await one("not-a-uuid")).status).toBe(401);
  });
});
