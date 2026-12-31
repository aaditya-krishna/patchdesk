import Link from "next/link";
import type { ReactElement } from "react";

import { EvalFixtureBadge, EvalMetrics } from "@/components/eval-summary";
import { requirePageActor } from "@/lib/auth/page";
import { listEvalRuns } from "@/lib/services/evals";

export const dynamic = "force-dynamic";

export default async function EvalsPage(): Promise<ReactElement> {
  await requirePageActor();
  const runs = await listEvalRuns();
  return (
    <div>
      <h1 className="text-xl font-semibold">Evaluation results</h1>
      <p className="mt-1 mb-4 text-sm text-zinc-600 dark:text-zinc-400">
        Each entry is one run on synthetic cases, so small differences may be noise. The saved
        reports list the limitations.
      </p>
      {runs.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400" data-testid="no-evals">
          No evaluation runs in this database yet. Run <code>pnpm evals --split dev</code>.
        </p>
      ) : (
        <ul className="space-y-3" data-testid="eval-list">
          {runs.map((run) => (
            <li
              key={run.id}
              className="space-y-2 rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/evals/${run.id}`} className="font-medium hover:underline">
                  {run.label}
                </Link>
                {run.fixture && <EvalFixtureBadge />}
                <span className="text-xs text-zinc-500">
                  {run.split} · {run.datasetSize} cases ·{" "}
                  {run.startedAt.slice(0, 16).replace("T", " ")} UTC
                </span>
              </div>
              <EvalMetrics run={run} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
