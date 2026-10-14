import { z } from "zod";

/** Test outcomes. A check that did not run is `not_run`, never `passed`. */
export const TestOutcomeSchema = z.enum(["passed", "failed", "not_run"]);
export type TestOutcome = z.infer<typeof TestOutcomeSchema>;

/**
 * The structured handoff the resolve-ticket skill writes to
 * `.patchdesk/handoff.json`. The worker (M6) validates it; an invalid or
 * missing handoff means the run failed. The agent's claimed `outcome` is
 * not trusted on its own: the worker re-checks the referenced check files.
 */
export const HandoffSchema = z.strictObject({
  ticketId: z.uuid(),
  outcome: z.enum(["fixed", "needs_information", "failed"]),
  summary: z.string().min(1).max(2_000),
  acceptanceCriteria: z.array(z.string().min(1).max(500)).max(10),
  evidenceSourceIds: z.array(z.string().min(1).max(200)).max(20),
  hypothesis: z.string().max(4_000),
  reproduction: z.strictObject({
    steps: z.array(z.string().min(1).max(500)).max(20),
    regressionTest: z
      .strictObject({ file: z.string().min(1).max(500), name: z.string().min(1).max(500) })
      .nullable(),
  }),
  changedFiles: z.array(z.string().min(1).max(500)).max(50),
  checks: z.array(z.string().min(1).max(500)).max(10),
  review: z
    .strictObject({
      verdict: z.enum(["approve", "changes_requested"]),
      concerns: z.array(z.string().min(1).max(1_000)).max(30),
    })
    .nullable(),
  unresolvedConcerns: z.array(z.string().min(1).max(1_000)).max(30),
  missingInformation: z.array(z.string().min(1).max(500)).max(20),
});
export type Handoff = z.infer<typeof HandoffSchema>;
