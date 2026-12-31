import "server-only";

import type { EvalMetric, EvalRunDetail, EvalRunSummary } from "@patchdesk/shared";
import { z } from "zod";

import { getDb } from "../db/client";
import type { EvalRun } from "../db/generated/prisma/client";

/** What evals/run_evals.ts and evals/run_patch_evals.ts store. Unknown fields are ignored. */
const number = z.number().nullish();
const ConfigSchema = z.object({
  label: z.string().optional(),
  runner: z.string().optional(),
  triage: z.object({ adapter: z.string(), model: z.string() }).nullish(),
});
const NotRunSchema = z.object({ notRun: z.literal(true), reason: z.string().nullish() });
const TriageSchema = z.object({
  accuracy: number,
  failures: number,
  clarificationRateUnderspecified: number,
  clarificationRateWellSpecified: number,
  latencyMsP50: number,
  estimatedCostUsd: number,
});
const SummarySchema = z.object({
  retrieval: z
    .array(z.object({ retriever: z.string(), recallAt5: number, hitAt5: number, mrr: number }))
    .optional(),
  triage: z.union([NotRunSchema, TriageSchema]).optional(),
  patch: z
    .array(
      z.object({
        variant: z.string(),
        cases: z.number(),
        expectedResults: z.number(),
        meanSeconds: number,
        totalCostUsd: number,
        models: z.array(z.string()),
      }),
    )
    .optional(),
  notRun: z.array(z.string()).optional(),
});

function metric(
  component: string,
  name: string,
  value: number | null | undefined,
  unit: EvalMetric["unit"],
): EvalMetric {
  return { component, name, value: value ?? null, unit };
}

/** Pure, so it can be tested without a database. */
export function summarizeEvalRun(run: EvalRun): EvalRunSummary {
  const config = ConfigSchema.safeParse(run.config);
  const stored = SummarySchema.safeParse(run.summary);
  const metrics: EvalMetric[] = [];
  const notRun: string[] = [];
  const models = new Set<string>();
  if (config.success && config.data.triage) {
    models.add(config.data.triage.model);
  }
  if (!stored.success) {
    notRun.push(
      run.summary === null
        ? "The eval command stopped before it finished."
        : "The stored summary has an unknown format.",
    );
  } else {
    for (const item of stored.data.retrieval ?? []) {
      const component = `retrieval: ${item.retriever}`;
      metrics.push(
        metric(component, "Recall@5", item.recallAt5, "ratio"),
        metric(component, "Hit@5", item.hitAt5, "ratio"),
        metric(component, "MRR", item.mrr, "score"),
      );
    }
    const triage = stored.data.triage;
    if (triage && "notRun" in triage) {
      notRun.push(`triage: ${triage.reason ?? "no reason recorded"}`);
    } else if (triage) {
      metrics.push(
        metric("triage", "Category accuracy", triage.accuracy, "ratio"),
        metric("triage", "Failed", triage.failures, "count"),
        metric(
          "triage",
          "Asked for details, unclear tickets",
          triage.clarificationRateUnderspecified,
          "ratio",
        ),
        metric(
          "triage",
          "Asked for details, clear tickets",
          triage.clarificationRateWellSpecified,
          "ratio",
        ),
        metric("triage", "Latency (median)", triage.latencyMsP50, "ms"),
        metric("triage", "Cost (upper bound)", triage.estimatedCostUsd, "usd"),
      );
    }
    for (const item of stored.data.patch ?? []) {
      const component = `patch: ${item.variant}`;
      item.models.forEach((model) => models.add(model));
      metrics.push(
        metric(component, "Cases", item.cases, "count"),
        metric(component, "Ended as expected", item.expectedResults, "count"),
        metric(
          component,
          "Mean duration",
          item.meanSeconds === null || item.meanSeconds === undefined
            ? null
            : item.meanSeconds * 1000,
          "ms",
        ),
        metric(component, "Total cost", item.totalCostUsd, "usd"),
      );
    }
    notRun.push(...(stored.data.notRun ?? []));
  }
  return {
    id: run.id,
    split: run.split,
    label: (config.success ? config.data.label : undefined) ?? "unlabeled",
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    datasetSize: run.datasetSize,
    datasetHash: run.datasetHash,
    reportPath: run.reportPath,
    fixture:
      config.success &&
      (config.data.triage?.adapter === "fixture" || config.data.runner === "fixture"),
    models: [...models],
    notRun,
    metrics,
  };
}

/** Newest first, at most 100. */
export async function listEvalRuns(): Promise<EvalRunSummary[]> {
  const runs = await getDb().evalRun.findMany({
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: 100,
  });
  return runs.map(summarizeEvalRun);
}

export async function getEvalRun(id: string): Promise<EvalRunDetail | null> {
  if (!z.uuid().safeParse(id).success) {
    return null;
  }
  const run = await getDb().evalRun.findUnique({
    where: { id },
    include: {
      results: {
        orderBy: [{ component: "asc" }, { caseId: "asc" }],
        select: { caseId: true, component: true, metrics: true },
      },
    },
  });
  return run ? { ...summarizeEvalRun(run), config: run.config, results: run.results } : null;
}
