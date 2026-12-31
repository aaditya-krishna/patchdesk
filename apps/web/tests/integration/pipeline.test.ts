import {
  ApproveResponseSchema,
  ClaimResponseSchema,
  ErrorResponseSchema,
  type CompleteRequest,
} from "@patchdesk/shared";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as claimRoute } from "@/app/api/internal/jobs/claim/route";
import { POST as completeRoute } from "@/app/api/internal/runs/[id]/complete/route";
import { POST as approveRoute } from "@/app/api/tickets/[id]/approvals/route";
import type { Actor } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { disconnectDb, getDb } from "@/lib/db/client";
import { approveTicket } from "@/lib/services/approvals";
import { ConflictError } from "@/lib/services/errors";
import {
  claimNextRun,
  completeRun,
  getRunDetail,
  heartbeat,
  recordArtifact,
  recordStep,
  requeueExpiredLeases,
} from "@/lib/services/runs";
import { createTicket } from "@/lib/services/tickets";
import { fixtureTriageAdapter } from "@/lib/services/triage/fixture";

import { jsonRequest, resetDb } from "./helpers";

// MOCK: the session lookup only. Role enforcement stays real.
vi.mock("@/lib/auth/session", () => ({ getActor: vi.fn() }));
const mockedGetActor = vi.mocked(getActor);

const WORKER_TOKEN = "w".repeat(48);
const developer: Actor = { login: "dev-user", role: "developer", source: "github" };
const viewer: Actor = { login: "viewer-user", role: "viewer", source: "github" };
const SHA = "a".repeat(40);

/** A bug ticket, which fixture triage moves to awaiting_approval. */
async function bugTicket(): Promise<string> {
  const ticket = await createTicket(
    {
      title: "Filtered complete marks wrong task",
      body: "Steps: filter, complete. Error: wrong task.",
    },
    developer,
    { triageAdapter: fixtureTriageAdapter, retriever: null },
  );
  expect(ticket.status).toBe("awaiting_approval");
  return ticket.id;
}

function approveRequest(ticketId: string, key: string | null): Promise<Response> {
  const request = new Request(`http://test/api/tickets/${ticketId}/approvals`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
    body: "{}",
  });
  return approveRoute(request, { params: Promise.resolve({ id: ticketId }) });
}

function complete(overrides: Partial<CompleteRequest> = {}): CompleteRequest {
  return {
    workerId: "worker-a",
    state: "needs_information",
    summary: "Could not reproduce",
    runner: "fixture-answer-key",
    modelIds: [],
    targetRepo: "patchdesk-demo-target",
    targetCommitSha: SHA,
    errors: [],
    ...overrides,
  };
}

async function step(
  runId: string,
  key: string,
  outcome: "passed" | "failed" | "not_run",
): Promise<void> {
  await recordStep(runId, "worker-a", {
    key,
    name: key,
    status: outcome === "passed" ? "succeeded" : "failed",
    outcome,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
  });
}

beforeEach(async () => {
  await resetDb();
  mockedGetActor.mockResolvedValue(developer);
  vi.stubEnv("PATCHDESK_WORKER_TOKEN", WORKER_TOKEN);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await disconnectDb();
});

describe("approvals", () => {
  it("creates exactly one approval and one run for a repeated Idempotency-Key", async () => {
    const ticketId = await bugTicket();
    const first = await approveRequest(ticketId, "key-repeat-0001");
    const second = await approveRequest(ticketId, "key-repeat-0001");
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const a = ApproveResponseSchema.parse(await first.json());
    const b = ApproveResponseSchema.parse(await second.json());
    expect(b.created).toBe(false);
    expect(b.run.id).toBe(a.run.id);
    expect(await getDb().agentRun.count()).toBe(1);
    expect((await getDb().ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe(
      "in_investigation",
    );
  });

  it("creates exactly one run when ten identical requests race", async () => {
    const ticketId = await bugTicket();
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        approveTicket(ticketId, "key-race-000001", developer, undefined),
      ),
    );
    expect(new Set(results.map((result) => result.run.id)).size).toBe(1);
    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(await getDb().approval.count()).toBe(1);
    expect(await getDb().agentRun.count()).toBe(1);
  });

  it("rejects a second approval with a different key while a run is active", async () => {
    const ticketId = await bugTicket();
    expect((await approveRequest(ticketId, "key-first-00001")).status).toBe(201);
    const second = await approveRequest(ticketId, "key-second-0001");
    expect(second.status).toBe(409);
    expect(await getDb().agentRun.count()).toBe(1);
  });

  it("requires an Idempotency-Key and the developer role", async () => {
    const ticketId = await bugTicket();
    const missing = await approveRequest(ticketId, null);
    expect(missing.status).toBe(400);
    expect(ErrorResponseSchema.parse(await missing.json()).error.code).toBe("validation_error");
    mockedGetActor.mockResolvedValue(viewer);
    expect((await approveRequest(ticketId, "key-viewer-0001")).status).toBe(403);
    expect(await getDb().agentRun.count()).toBe(0);
  });

  it("refuses to approve a ticket that is not awaiting approval", async () => {
    const ticket = await createTicket(
      { title: "How do I export?", body: "How do I export tasks?" },
      developer,
      {
        triageAdapter: fixtureTriageAdapter,
        retriever: null,
      },
    );
    expect(ticket.status).toBe("triaged");
    expect((await approveRequest(ticket.id, "key-question-01")).status).toBe(409);
  });
});

describe("job claiming and leases", () => {
  it("lets exactly one of two concurrent workers claim a queued run", async () => {
    const ticketId = await bugTicket();
    await approveTicket(ticketId, "key-claim-00001", developer, undefined);
    const [a, b] = await Promise.all([
      claimNextRun("worker-a", 60, null),
      claimNextRun("worker-b", 60, null),
    ]);
    expect([a, b].filter((claim) => claim !== null)).toHaveLength(1);
    const claimed = a ?? b;
    expect(claimed?.run.branchName).toMatch(/^patchdesk\/run-[0-9a-f]{8}$/);
    expect(claimed?.context.recipeVersion).toBe("ctx-v1");
    expect(claimed?.context.ticket.id).toBe(ticketId);
    const run = await getDb().agentRun.findUniqueOrThrow({ where: { id: claimed?.run.id ?? "" } });
    expect(run).toMatchObject({ state: "running", attempt: 1 });
  });

  it("returns an expired lease to the queue, then fails the run after max attempts", async () => {
    const ticketId = await bugTicket();
    await approveTicket(ticketId, "key-lease-00001", developer, undefined);
    const first = await claimNextRun("worker-a", 60, null);
    const runId = first?.run.id ?? "";
    // Simulate a crashed worker: its lease is in the past.
    await getDb().agentRun.update({ where: { id: runId }, data: { leaseExpiresAt: new Date(0) } });
    expect(await requeueExpiredLeases()).toBe(1);
    expect(await getDb().agentRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({
      state: "queued",
      leaseOwner: null,
    });

    const second = await claimNextRun("worker-b", 60, null);
    expect(second?.run.id).toBe(runId);
    expect(second?.run.attempt).toBe(2);
    await getDb().agentRun.update({ where: { id: runId }, data: { leaseExpiresAt: new Date(0) } });
    await requeueExpiredLeases();
    const failed = await getRunDetail(runId);
    expect(failed?.state).toBe("failed");
    expect(failed?.errors.map((error) => error.code)).toEqual(["lease_expired", "lease_expired"]);
    expect((await getDb().ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe(
      "triaged",
    );
  });

  it("rejects heartbeats and writes from a worker that does not hold the lease", async () => {
    const ticketId = await bugTicket();
    await approveTicket(ticketId, "key-owner-00001", developer, undefined);
    const claim = await claimNextRun("worker-a", 60, null);
    const runId = claim?.run.id ?? "";
    await expect(heartbeat(runId, "worker-b", 60)).rejects.toBeInstanceOf(ConflictError);
    await expect(
      recordArtifact(runId, "worker-b", {
        kind: "log",
        name: "x.log",
        contentType: "text/plain",
        content: "x",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(completeRun(runId, complete({ workerId: "worker-b" }))).rejects.toBeInstanceOf(
      ConflictError,
    );
    await expect(heartbeat(runId, "worker-a", 60)).resolves.toBeInstanceOf(Date);
  });
});

describe("steps, artifacts, and completion", () => {
  async function claimed(): Promise<{ ticketId: string; runId: string }> {
    const ticketId = await bugTicket();
    await approveTicket(ticketId, "key-complete-01", developer, undefined);
    const claim = await claimNextRun("worker-a", 120, null);
    return { ticketId, runId: claim?.run.id ?? "" };
  }

  it("records steps and artifacts idempotently, keeping artifact content as-is", async () => {
    const { runId } = await claimed();
    await step(runId, "verify:full-suite", "failed");
    await step(runId, "verify:full-suite", "passed");
    const log = "line 1\n\u001b[31mFAIL\u001b[0m exact bytes kept\n";
    const a = await recordArtifact(runId, "worker-a", {
      kind: "log",
      name: "agent.log",
      contentType: "text/plain",
      content: "old",
    });
    const b = await recordArtifact(runId, "worker-a", {
      kind: "log",
      name: "agent.log",
      contentType: "text/plain",
      content: log,
    });
    expect(b.id).toBe(a.id);
    const detail = await getRunDetail(runId);
    expect(detail?.steps).toHaveLength(1);
    expect(detail?.steps[0]?.outcome).toBe("passed");
    expect(detail?.artifacts).toHaveLength(1);
    const stored = await getDb().patchArtifact.findUniqueOrThrow({ where: { id: a.id } });
    expect(stored.content).toBe(log);
  });

  it("refuses a success state without fail-before, pass-after, and a passing suite", async () => {
    const { runId } = await claimed();
    await expect(completeRun(runId, complete({ state: "review_required" }))).rejects.toThrow(
      /verify:regression-before was not recorded/,
    );
    await step(runId, "verify:regression-before", "failed");
    await step(runId, "verify:regression-after", "passed");
    await step(runId, "verify:full-suite", "not_run");
    await expect(completeRun(runId, complete({ state: "review_required" }))).rejects.toThrow(
      /verify:full-suite is not_run, expected passed/,
    );
    await step(runId, "verify:full-suite", "passed");
    await completeRun(
      runId,
      complete({ state: "review_required", summary: "Fixed; publishing unavailable" }),
    );
    expect((await getRunDetail(runId))?.state).toBe("review_required");
  });

  it("ends an unreproduced run in needs_information and returns the ticket", async () => {
    const { ticketId, runId } = await claimed();
    await completeRun(runId, complete());
    expect((await getRunDetail(runId))?.state).toBe("needs_information");
    expect((await getDb().ticket.findUniqueOrThrow({ where: { id: ticketId } })).status).toBe(
      "triaged",
    );
    await expect(completeRun(runId, complete())).rejects.toBeInstanceOf(ConflictError);
  });
});

describe("internal endpoints", () => {
  it("require the worker token", async () => {
    const wrong = new Request("http://test/api/internal/jobs/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${"x".repeat(48)}` },
      body: JSON.stringify({ workerId: "worker-a", leaseSeconds: 60 }),
    });
    expect((await claimRoute(wrong)).status).toBe(401);
    const none = jsonRequest("http://test/api/internal/jobs/claim", "POST", {
      workerId: "w",
      leaseSeconds: 60,
    });
    expect((await claimRoute(none)).status).toBe(401);
  });

  it("claim returns 204 when nothing is queued and 200 with context otherwise", async () => {
    const auth = { "Content-Type": "application/json", Authorization: `Bearer ${WORKER_TOKEN}` };
    const body = JSON.stringify({ workerId: "worker-a", leaseSeconds: 60 });
    expect(
      (await claimRoute(new Request("http://test", { method: "POST", headers: auth, body })))
        .status,
    ).toBe(204);
    const ticketId = await bugTicket();
    await approveTicket(ticketId, "key-route-00001", developer, undefined);
    const response = await claimRoute(
      new Request("http://test", { method: "POST", headers: auth, body }),
    );
    expect(response.status).toBe(200);
    expect(ClaimResponseSchema.parse(await response.json()).context.limits.editablePaths).toEqual([
      "src/",
      "tests/",
    ]);
  });

  it("complete answers 409 to changes the worker may not make, and changes nothing", async () => {
    const ticketId = await bugTicket();
    await approveTicket(ticketId, "key-route-00002", developer, undefined);
    const claim = await claimNextRun("worker-a", 120, null);
    const runId = claim?.run.id ?? "";
    const send = (body: CompleteRequest, token = WORKER_TOKEN): Promise<Response> =>
      completeRoute(
        new Request("http://test", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: runId }) },
      );
    const expectConflict = async (body: CompleteRequest, state: string): Promise<void> => {
      const response = await send(body);
      expect(response.status).toBe(409);
      expect(ErrorResponseSchema.parse(await response.json()).error.code).toBe("conflict");
      expect((await getRunDetail(runId))?.state).toBe(state);
    };

    expect((await send(complete(), "x".repeat(48))).status).toBe(401);
    // Success without the recorded checks that support it.
    await expectConflict(complete({ state: "review_required" }), "running");
    // A worker that does not hold the lease.
    await expectConflict(complete({ workerId: "worker-b" }), "running");

    expect((await send(complete())).status).toBe(200);
    // A finished run cannot be moved to another state.
    await expectConflict(complete({ state: "failed" }), "needs_information");
  });

  it("complete rejects a success claim without a PR URL for draft_pr_created", async () => {
    const request = new Request("http://test", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${WORKER_TOKEN}` },
      body: JSON.stringify(complete({ state: "draft_pr_created" })),
    });
    const response = await completeRoute(request, {
      params: Promise.resolve({ id: "11111111-1111-4111-8111-111111111111" }),
    });
    expect(response.status).toBe(400);
  });
});
