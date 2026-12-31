import { notFound } from "next/navigation";
import type { ReactElement } from "react";

import { EvalFixtureBadge, EvalMetrics } from "@/components/eval-summary";
import { requirePageActor } from "@/lib/auth/page";
import { getEvalRun } from "@/lib/services/evals";

export const dynamic = "force-dynamic";

export default async function EvalRunPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactElement> {
  await requirePageActor();
  const { id } = await params;
  const run = await getEvalRun(id);
  if (!run) {
    notFound();
  }
  return (
    <article className="space-y-6">
      <header>
        <div className="flex items-center gap-3">
          <h1 className="text-xl font-semibold">{run.label}</h1>
          {run.fixture && <EvalFixtureBadge />}
        </div>
        <p className="text-xs text-zinc-500">
          {run.split} · {run.datasetSize} cases · started {run.startedAt} ·{" "}
          {run.finishedAt ? `finished ${run.finishedAt}` : "not finished"}
        </p>
        <p className="text-xs text-zinc-500">
          Models: {run.models.join(", ") || "none"} · Report: {run.reportPath ?? "none"} · Dataset
          sha256 {run.datasetHash.slice(0, 16)}
        </p>
      </header>
      <EvalMetrics run={run} />
      <section aria-labelledby="cases-heading">
        <h2 id="cases-heading" className="mb-2 text-base font-semibold">
          Results per case
        </h2>
        <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
          <table className="w-full text-left text-xs" data-testid="eval-results">
            <thead className="text-zinc-500">
              <tr>
                <th className="px-3 py-2">Case</th>
                <th className="px-3 py-2">Part</th>
                <th className="px-3 py-2">Measurements</th>
              </tr>
            </thead>
            <tbody>
              {run.results.map((result) => (
                <tr
                  key={`${result.component}:${result.caseId}`}
                  className="border-t border-zinc-200 align-top dark:border-zinc-800"
                >
                  <td className="px-3 py-2 whitespace-nowrap">{result.caseId}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{result.component}</td>
                  <td className="px-3 py-2 break-words">
                    <code>{JSON.stringify(result.metrics)}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <details className="text-xs">
        <summary>Configuration</summary>
        <pre className="mt-2 overflow-x-auto">{JSON.stringify(run.config, null, 2)}</pre>
      </details>
    </article>
  );
}
