import { z } from "zod";

import { TestOutcomeSchema } from "./handoff";

export const RUN_STATES = [
  "queued",
  "running",
  "needs_information",
  "failed",
  "review_required",
  "draft_pr_created",
] as const;
export const RunStateSchema = z.enum(RUN_STATES);
export type RunState = z.infer<typeof RunStateSchema>;

/** States a run can end in. Only the worker reports these. */
export const TERMINAL_RUN_STATES = [
  "needs_information",
  "failed",
  "review_required",
  "draft_pr_created",
] as const;
export const TerminalRunStateSchema = z.enum(TERMINAL_RUN_STATES);

export const StepStatusSchema = z.enum(["running", "succeeded", "failed", "skipped"]);

export const ARTIFACT_KINDS = ["log", "diff", "handoff", "check", "transcript", "context"] as const;
export const ArtifactKindSchema = z.enum(ARTIFACT_KINDS);

/** 5 MB of text per artifact; larger logs are rejected rather than silently truncated. */
export const MAX_ARTIFACT_CHARS = 5_000_000;

const workerId = z.string().regex(/^[a-zA-Z0-9._-]{1,100}$/);
const isoDate = z.iso.datetime();

// --- Public API -------------------------------------------------------------

export const ApproveRequestSchema = z.strictObject({
  note: z.string().trim().max(1_000).optional(),
});

/** Idempotency-Key header: 8-100 characters of [A-Za-z0-9_-]. */
export const IdempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,100}$/);

export const RunStepSchema = z.strictObject({
  key: z.string(),
  name: z.string(),
  status: StepStatusSchema,
  outcome: TestOutcomeSchema.nullable(),
  startedAt: isoDate,
  finishedAt: isoDate.nullable(),
  detail: z.unknown().nullable(),
});

export const ArtifactMetaSchema = z.strictObject({
  id: z.uuid(),
  kind: ArtifactKindSchema,
  name: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int(),
  sha256: z.string(),
});

export const RunSummarySchema = z.strictObject({
  id: z.uuid(),
  ticketId: z.uuid(),
  state: RunStateSchema,
  attempt: z.number().int(),
  runner: z.string().nullable(),
  queuedAt: isoDate,
  startedAt: isoDate.nullable(),
  finishedAt: isoDate.nullable(),
  summary: z.string().nullable(),
  prUrl: z.string().nullable(),
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunDetailSchema = RunSummarySchema.extend({
  approvedBy: z.string(),
  modelIds: z.array(z.string()),
  targetRepo: z.string().nullable(),
  targetCommitSha: z.string().nullable(),
  branchName: z.string().nullable(),
  contextRecipeVersion: z.string().nullable(),
  retrievedSourceIds: z.array(z.string()),
  errors: z.array(z.strictObject({ code: z.string(), message: z.string(), at: isoDate })),
  inputTokens: z.number().int().nullable(),
  outputTokens: z.number().int().nullable(),
  costUsd: z.number().nullable(),
  prNumber: z.number().int().nullable(),
  steps: z.array(RunStepSchema),
  artifacts: z.array(ArtifactMetaSchema),
});
export type RunDetail = z.infer<typeof RunDetailSchema>;

export const ApproveResponseSchema = z.strictObject({
  approval: z.strictObject({ id: z.uuid(), approvedBy: z.string(), createdAt: isoDate }),
  run: RunSummarySchema,
  /** False when this Idempotency-Key was already used: the original approval and run are returned. */
  created: z.boolean(),
});
export type ApproveResponse = z.infer<typeof ApproveResponseSchema>;

export const RunResponseSchema = z.strictObject({ run: RunDetailSchema });
export const TicketRunsResponseSchema = z.strictObject({ runs: z.array(RunSummarySchema) });

// --- Context recipe -----------------------------------------------------------

export const RunContextSchema = z.strictObject({
  recipeVersion: z.string(),
  ticket: z.strictObject({ id: z.uuid(), title: z.string(), body: z.string() }),
  triage: z
    .strictObject({
      category: z.string(),
      summary: z.string(),
      acceptanceCriteria: z.array(z.string()),
      missingInformation: z.array(z.string()),
      adapter: z.string(),
    })
    .nullable(),
  evidence: z.array(
    z.strictObject({ sourceId: z.string(), title: z.string(), excerpt: z.string() }),
  ),
  limits: z.strictObject({
    editablePaths: z.array(z.string()),
    forbiddenPaths: z.array(z.string()),
    allowedActions: z.array(z.string()),
    tokenBudget: z.number().int(),
    maxBudgetUsd: z.number(),
    wallClockSeconds: z.number().int(),
    maxTurns: z.number().int(),
  }),
  /** Rough size of this context (characters / 4). */
  estimatedTokens: z.number().int(),
  untrustedDataNotice: z.string(),
});
export type RunContext = z.infer<typeof RunContextSchema>;

// --- Internal worker API ------------------------------------------------------

export const ClaimRequestSchema = z.strictObject({
  workerId,
  leaseSeconds: z.number().int().min(30).max(900),
});

export const ClaimResponseSchema = z.strictObject({
  run: z.strictObject({
    id: z.uuid(),
    ticketId: z.uuid(),
    attempt: z.number().int(),
    branchName: z.string(),
  }),
  context: RunContextSchema,
});
export type ClaimResponse = z.infer<typeof ClaimResponseSchema>;

export const HeartbeatRequestSchema = z.strictObject({
  workerId,
  leaseSeconds: z.number().int().min(30).max(900),
});

export const StepReportSchema = z.strictObject({
  workerId,
  key: z.string().regex(/^[a-z0-9:_-]{1,100}$/),
  name: z.string().min(1).max(200),
  status: StepStatusSchema,
  outcome: TestOutcomeSchema.optional(),
  startedAt: isoDate,
  finishedAt: isoDate.optional(),
  detail: z.record(z.string(), z.unknown()).optional(),
});

export const ArtifactUploadSchema = z.strictObject({
  workerId,
  kind: ArtifactKindSchema,
  name: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),
  contentType: z.string().min(1).max(100),
  content: z.string().max(MAX_ARTIFACT_CHARS),
});

export const CompleteRequestSchema = z
  .strictObject({
    workerId,
    state: TerminalRunStateSchema,
    summary: z.string().min(1).max(4_000),
    runner: z.string().min(1).max(100),
    modelIds: z.array(z.string().max(100)).max(10),
    targetRepo: z.string().min(1).max(300),
    targetCommitSha: z.string().regex(/^[0-9a-f]{40}$/),
    inputTokens: z.number().int().min(0).optional(),
    outputTokens: z.number().int().min(0).optional(),
    costUsd: z.number().min(0).optional(),
    errors: z
      .array(z.strictObject({ code: z.string().max(100), message: z.string().max(2_000) }))
      .max(50),
    prUrl: z.url().optional(),
    prNumber: z.number().int().positive().optional(),
  })
  .superRefine((value, context) => {
    const hasPr = value.prUrl !== undefined && value.prNumber !== undefined;
    if (value.state === "draft_pr_created" && !hasPr) {
      context.addIssue({ code: "custom", message: "draft_pr_created requires prUrl and prNumber" });
    }
    if (
      value.state !== "draft_pr_created" &&
      (value.prUrl !== undefined || value.prNumber !== undefined)
    ) {
      context.addIssue({
        code: "custom",
        message: "prUrl/prNumber are only allowed with draft_pr_created",
      });
    }
  });
export type CompleteRequest = z.infer<typeof CompleteRequestSchema>;
