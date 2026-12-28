import "server-only";

import { createHash } from "node:crypto";

import type {
  ClaimResponse,
  CompleteRequest,
  RunDetail,
  RunState,
  RunSummary,
} from "@patchdesk/shared";

import { getDb } from "../db/client";
import type { AgentRun, Prisma } from "../db/generated/prisma/client";
import { buildRunContext } from "./context";
import { ConflictError, IllegalTransitionError, NotFoundError } from "./errors";
import { getConfiguredRetriever, type Retriever } from "./retrieval";
import { isLegalRunTransition, SUCCESS_STATES, successCheckViolations } from "./run-state";
import { getTicket, transitionTicket } from "./tickets";

type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;

export interface RunError {
  code: string;
  message: string;
  at: string;
}

function errorsOf(run: Pick<AgentRun, "errors">): RunError[] {
  return Array.isArray(run.errors) ? (run.errors as unknown as RunError[]) : [];
}

export function branchNameFor(runId: string): string {
  return `patchdesk/run-${runId.slice(0, 8)}`;
}

/**
 * The only function that changes a run's state. Rejects transitions not in
 * RUN_TRANSITIONS; with `expectOwner`, also requires the caller to hold the
 * lease. Compare-and-set, so concurrent transitions cannot both win.
 */
export async function transitionRun(
  id: string,
  to: RunState,
  options: { db?: Db; expectOwner?: string; data?: Prisma.AgentRunUpdateManyMutationInput } = {},
): Promise<void> {
  const db = options.db ?? getDb();
  const current = await db.agentRun.findUnique({
    where: { id },
    select: { state: true, leaseOwner: true },
  });
  if (!current) {
    throw new NotFoundError(`Run ${id} not found`);
  }
  if (!isLegalRunTransition(current.state, to)) {
    throw new IllegalTransitionError("run", current.state, to);
  }
  if (options.expectOwner !== undefined && current.leaseOwner !== options.expectOwner) {
    throw new ConflictError(`Run ${id} is not leased by ${options.expectOwner}`);
  }
  const updated = await db.agentRun.updateMany({
    where: {
      id,
      state: current.state,
      ...(options.expectOwner !== undefined ? { leaseOwner: options.expectOwner } : {}),
    },
    data: { ...options.data, state: to },
  });
  if (updated.count !== 1) {
    throw new ConflictError(`Run ${id} changed state concurrently`);
  }
}

/** A failed or unresolved run returns the ticket for a new decision. */
async function releaseTicket(db: Db, ticketId: string): Promise<void> {
  const ticket = await db.ticket.findUnique({ where: { id: ticketId }, select: { status: true } });
  if (ticket?.status === "in_investigation") {
    await transitionTicket(ticketId, "triaged", { db });
  }
}

/**
 * Returns expired leases to the queue, or fails runs that have used all their
 * attempts. Without this, a crashed worker would leave runs `running` forever.
 */
export async function requeueExpiredLeases(now: Date = new Date()): Promise<number> {
  return getDb().$transaction(async (tx) => {
    const expired = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "AgentRun"
      WHERE "state" = 'running' AND "leaseExpiresAt" < ${now}
      FOR UPDATE SKIP LOCKED`;
    for (const { id } of expired) {
      const run = await tx.agentRun.findUniqueOrThrow({ where: { id } });
      const error: RunError = {
        code: "lease_expired",
        message: `Lease held by ${run.leaseOwner ?? "unknown"} expired at ${run.leaseExpiresAt?.toISOString() ?? "?"}`,
        at: now.toISOString(),
      };
      const errors = [...errorsOf(run), error] as unknown as Prisma.InputJsonValue;
      if (run.attempt < run.maxAttempts) {
        await transitionRun(id, "queued", {
          db: tx,
          data: { leaseOwner: null, leaseExpiresAt: null, errors },
        });
      } else {
        await transitionRun(id, "failed", {
          db: tx,
          data: {
            leaseOwner: null,
            leaseExpiresAt: null,
            finishedAt: now,
            errors,
            summary: `Failed after ${run.attempt} attempts: the worker stopped heartbeating.`,
          },
        });
        await releaseTicket(tx, run.ticketId);
      }
    }
    return expired.length;
  });
}

/**
 * Atomically claims the oldest queued run (FOR UPDATE SKIP LOCKED), takes a
 * lease, and returns it with its assembled context. Null when nothing is queued.
 */
export async function claimNextRun(
  workerId: string,
  leaseSeconds: number,
  retriever: Retriever | null = getConfiguredRetriever(),
): Promise<ClaimResponse | null> {
  await requeueExpiredLeases();
  const now = new Date();
  const claimed = await getDb().$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "AgentRun"
      WHERE "state" = 'queued'
      ORDER BY "queuedAt", "id"
      LIMIT 1
      FOR UPDATE SKIP LOCKED`;
    const id = rows[0]?.id;
    if (!id) {
      return null;
    }
    await transitionRun(id, "running", {
      db: tx,
      data: {
        leaseOwner: workerId,
        leaseExpiresAt: new Date(now.getTime() + leaseSeconds * 1000),
        heartbeatAt: now,
        attempt: { increment: 1 },
        startedAt: now,
        branchName: branchNameFor(id),
      },
    });
    return tx.agentRun.findUniqueOrThrow({ where: { id } });
  });
  if (!claimed) {
    return null;
  }
  const ticket = await getTicket(claimed.ticketId);
  if (!ticket) {
    throw new NotFoundError(`Ticket ${claimed.ticketId} not found`);
  }
  const context = await buildRunContext(ticket, retriever);
  await getDb().agentRun.update({
    where: { id: claimed.id },
    data: {
      contextRecipeVersion: context.recipeVersion,
      retrievedSourceIds: context.evidence.map((item) => item.sourceId),
    },
  });
  return {
    run: {
      id: claimed.id,
      ticketId: claimed.ticketId,
      attempt: claimed.attempt,
      branchName: claimed.branchName ?? branchNameFor(claimed.id),
    },
    context,
  };
}

/** Throws ConflictError unless `workerId` holds an unexpired lease on a running run. */
async function assertActiveLease(db: Db, runId: string, workerId: string): Promise<AgentRun> {
  const run = await db.agentRun.findUnique({ where: { id: runId } });
  if (!run) {
    throw new NotFoundError(`Run ${runId} not found`);
  }
  const live = run.leaseExpiresAt !== null && run.leaseExpiresAt.getTime() > Date.now();
  if (run.state !== "running" || run.leaseOwner !== workerId || !live) {
    throw new ConflictError(`Worker ${workerId} does not hold an active lease on run ${runId}`);
  }
  return run;
}

export async function heartbeat(
  runId: string,
  workerId: string,
  leaseSeconds: number,
): Promise<Date> {
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + leaseSeconds * 1000);
  const updated = await getDb().agentRun.updateMany({
    where: { id: runId, state: "running", leaseOwner: workerId, leaseExpiresAt: { gt: now } },
    data: { leaseExpiresAt, heartbeatAt: now },
  });
  if (updated.count !== 1) {
    throw new ConflictError(`Lease on run ${runId} is not held by ${workerId} or has expired`);
  }
  return leaseExpiresAt;
}

export interface StepInput {
  key: string;
  name: string;
  status: "running" | "succeeded" | "failed" | "skipped";
  outcome?: "passed" | "failed" | "not_run";
  startedAt: string;
  finishedAt?: string;
  detail?: Record<string, unknown>;
}

/** Idempotent: re-reporting a step key updates the same row. */
export async function recordStep(runId: string, workerId: string, step: StepInput): Promise<void> {
  const db = getDb();
  await assertActiveLease(db, runId, workerId);
  const data = {
    name: step.name,
    status: step.status,
    outcome: step.outcome ?? null,
    startedAt: new Date(step.startedAt),
    finishedAt: step.finishedAt ? new Date(step.finishedAt) : null,
    detail: (step.detail ?? {}) as Prisma.InputJsonValue,
  };
  await db.runStep.upsert({
    where: { runId_key: { runId, key: step.key } },
    create: { runId, key: step.key, ...data },
    update: data,
  });
}

/** Idempotent: re-uploading (runId, kind, name) replaces the content. Content is stored as-is. */
export async function recordArtifact(
  runId: string,
  workerId: string,
  artifact: { kind: string; name: string; contentType: string; content: string },
): Promise<{ id: string; sha256: string }> {
  const db = getDb();
  await assertActiveLease(db, runId, workerId);
  const sha256 = createHash("sha256").update(artifact.content).digest("hex");
  const data = {
    contentType: artifact.contentType,
    content: artifact.content,
    sizeBytes: Buffer.byteLength(artifact.content, "utf8"),
    sha256,
  };
  const row = await db.patchArtifact.upsert({
    where: { runId_kind_name: { runId, kind: artifact.kind, name: artifact.name } },
    create: { runId, kind: artifact.kind, name: artifact.name, ...data },
    update: data,
    select: { id: true },
  });
  return { id: row.id, sha256 };
}

/**
 * Ends a run in a terminal state. Success states are refused unless the
 * recorded verification steps show fail-before, pass-after, and a passing
 * full suite: a worker cannot claim success it did not record.
 */
export async function completeRun(runId: string, request: CompleteRequest): Promise<void> {
  const now = new Date();
  await getDb().$transaction(async (tx) => {
    const run = await assertActiveLease(tx, runId, request.workerId);
    if (SUCCESS_STATES.includes(request.state)) {
      const steps = await tx.runStep.findMany({
        where: { runId },
        select: { key: true, outcome: true },
      });
      const violations = successCheckViolations(steps);
      if (violations.length > 0) {
        throw new ConflictError(`Checks do not support ${request.state}: ${violations.join("; ")}`);
      }
    }
    const errors = [
      ...errorsOf(run),
      ...request.errors.map((error) => ({ ...error, at: now.toISOString() })),
    ] as unknown as Prisma.InputJsonValue;
    await transitionRun(runId, request.state, {
      db: tx,
      expectOwner: request.workerId,
      data: {
        finishedAt: now,
        leaseOwner: null,
        leaseExpiresAt: null,
        summary: request.summary,
        runner: request.runner,
        modelIds: request.modelIds,
        targetRepo: request.targetRepo,
        targetCommitSha: request.targetCommitSha,
        inputTokens: request.inputTokens ?? null,
        outputTokens: request.outputTokens ?? null,
        costUsd: request.costUsd ?? null,
        prUrl: request.prUrl ?? null,
        prNumber: request.prNumber ?? null,
        errors,
      },
    });
    if (request.state === "failed" || request.state === "needs_information") {
      await releaseTicket(tx, run.ticketId);
    }
  });
}

function toSummary(run: AgentRun): RunSummary {
  return {
    id: run.id,
    ticketId: run.ticketId,
    state: run.state,
    attempt: run.attempt,
    runner: run.runner,
    queuedAt: run.queuedAt.toISOString(),
    startedAt: run.startedAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
    summary: run.summary,
    prUrl: run.prUrl,
  };
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

export async function listRunsForTicket(ticketId: string): Promise<RunSummary[]> {
  const runs = await getDb().agentRun.findMany({
    where: { ticketId },
    orderBy: [{ queuedAt: "desc" }, { id: "desc" }],
  });
  return runs.map(toSummary);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getRunDetail(runId: string): Promise<RunDetail | null> {
  if (!UUID_PATTERN.test(runId)) {
    return null;
  }
  const run = await getDb().agentRun.findUnique({
    where: { id: runId },
    include: {
      approval: { select: { approvedBy: true } },
      steps: { orderBy: [{ startedAt: "asc" }, { key: "asc" }] },
      artifacts: {
        orderBy: [{ kind: "asc" }, { name: "asc" }],
        select: {
          id: true,
          kind: true,
          name: true,
          contentType: true,
          sizeBytes: true,
          sha256: true,
        },
      },
    },
  });
  if (!run) {
    return null;
  }
  return {
    ...toSummary(run),
    approvedBy: run.approval.approvedBy,
    modelIds: stringArray(run.modelIds),
    targetRepo: run.targetRepo,
    targetCommitSha: run.targetCommitSha,
    branchName: run.branchName,
    contextRecipeVersion: run.contextRecipeVersion,
    retrievedSourceIds: stringArray(run.retrievedSourceIds),
    errors: errorsOf(run),
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    costUsd: run.costUsd,
    prNumber: run.prNumber,
    steps: run.steps.map((step) => ({
      key: step.key,
      name: step.name,
      status: step.status,
      outcome: step.outcome,
      startedAt: step.startedAt.toISOString(),
      finishedAt: step.finishedAt?.toISOString() ?? null,
      detail: step.detail ?? null,
    })),
    artifacts: run.artifacts.map((artifact) => ({
      ...artifact,
      kind: artifact.kind as RunDetail["artifacts"][number]["kind"],
    })),
  };
}

export async function getArtifactContent(
  runId: string,
  artifactId: string,
): Promise<{ name: string; contentType: string; content: string } | null> {
  if (!UUID_PATTERN.test(runId) || !UUID_PATTERN.test(artifactId)) {
    return null;
  }
  return getDb().patchArtifact.findFirst({
    where: { id: artifactId, runId },
    select: { name: true, contentType: true, content: true },
  });
}
