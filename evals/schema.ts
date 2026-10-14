import { z } from "zod";

export const SPLITS = ["dev", "heldout"] as const;
export type Split = (typeof SPLITS)[number];

export const CATEGORIES = ["bug", "feature_request", "question", "duplicate", "unclear"] as const;

/** One labeled eval ticket. Labels are answer keys: never indexed for retrieval. */
export const EvalCaseSchema = z.strictObject({
  id: z.string().regex(/^EV-\d{3}$/),
  split: z.enum(SPLITS),
  synthetic: z.boolean(),
  title: z.string().min(1),
  body: z.string().min(1),
  labels: z.strictObject({
    category: z.enum(CATEGORIES),
    underspecified: z.boolean(),
    relevantSourceIds: z.array(z.string()),
    noMatch: z.boolean(),
    tags: z.array(z.string()),
  }),
  notes: z.string(),
});
export type EvalCase = z.infer<typeof EvalCaseSchema>;
