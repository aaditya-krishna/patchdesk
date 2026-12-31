import { z } from "zod";

const isoDate = z.iso.datetime();

/** One aggregate number. `value` is null when it could not be measured; it is never estimated. */
export const EvalMetricSchema = z.strictObject({
  component: z.string(),
  name: z.string(),
  value: z.number().nullable(),
  unit: z.enum(["ratio", "count", "score", "ms", "usd"]),
});
export type EvalMetric = z.infer<typeof EvalMetricSchema>;

export const EvalRunSummarySchema = z.strictObject({
  id: z.uuid(),
  /** "dev", "heldout", or "patch" (investigations of seeded bugs). */
  split: z.string(),
  label: z.string(),
  startedAt: isoDate,
  /** Null when the eval command stopped before it finished. */
  finishedAt: isoDate.nullable(),
  datasetSize: z.number().int(),
  datasetHash: z.string(),
  reportPath: z.string().nullable(),
  /** True when triage or the runner was a fixture, so the numbers do not describe a model. */
  fixture: z.boolean(),
  models: z.array(z.string()),
  /** Why a part of the run produced no numbers. */
  notRun: z.array(z.string()),
  metrics: z.array(EvalMetricSchema),
});
export type EvalRunSummary = z.infer<typeof EvalRunSummarySchema>;

export const EvalRunDetailSchema = EvalRunSummarySchema.extend({
  config: z.unknown(),
  results: z.array(
    z.strictObject({ caseId: z.string(), component: z.string(), metrics: z.unknown() }),
  ),
});
export type EvalRunDetail = z.infer<typeof EvalRunDetailSchema>;

export const EvalRunsResponseSchema = z.strictObject({ evalRuns: z.array(EvalRunSummarySchema) });
export const EvalRunResponseSchema = z.strictObject({ evalRun: EvalRunDetailSchema });
