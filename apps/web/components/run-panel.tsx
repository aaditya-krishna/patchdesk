"use client";

import { RunResponseSchema, type RunDetail, type RunState } from "@patchdesk/shared";
import { useEffect, useState, type ReactElement } from "react";

const ACTIVE: readonly RunState[] = ["queued", "running"];

const STATE_STYLES: Record<RunState, string> = {
  queued: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  running: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
  needs_information: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  failed: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200",
  review_required: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  draft_pr_created: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
};

const OUTCOME_STYLES: Record<string, string> = {
  passed: "text-emerald-700 dark:text-emerald-300",
  failed: "text-red-700 dark:text-red-300",
  not_run: "text-amber-700 dark:text-amber-300",
};

const POLL_MS = 2_000;

/** Shows one run and polls for updates while it is queued or running. */
export function RunPanel({ initial }: { initial: RunDetail }): ReactElement {
  const [run, setRun] = useState(initial);
  const active = ACTIVE.includes(run.state);

  useEffect(() => {
    if (!active) {
      return;
    }
    const timer = setInterval(() => {
      void fetch(`/api/runs/${run.id}`)
        .then((response) => (response.ok ? response.json() : null))
        .then((json: unknown) => {
          const parsed = RunResponseSchema.safeParse(json);
          if (parsed.success) {
            setRun(parsed.data.run);
          }
        })
        .catch(() => undefined);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [active, run.id]);

  const fixture = run.runner?.startsWith("fixture") ?? false;

  return (
    <section
      data-testid="run-panel"
      className="space-y-3 rounded-lg border border-zinc-200 bg-white p-4 text-sm dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">Run {run.id.slice(0, 8)}</h3>
        <span
          data-testid="run-state"
          className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${STATE_STYLES[run.state]}`}
        >
          {run.state.replaceAll("_", " ")}
        </span>
        {fixture && (
          <span
            data-testid="run-fixture-badge"
            title="This run used the fixture runner (answer key), not a coding agent"
            className="inline-flex rounded border border-amber-500 px-1.5 py-0.5 text-xs font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-300"
          >
            fixture runner
          </span>
        )}
        <span className="text-xs text-zinc-500">
          attempt {run.attempt} · approved by {run.approvedBy}
        </span>
      </div>

      {run.summary && <p data-testid="run-summary">{run.summary}</p>}
      {run.prUrl && (
        <p>
          Draft PR:{" "}
          <a className="underline" href={run.prUrl} rel="noreferrer noopener" target="_blank">
            {run.prUrl}
          </a>{" "}
          <span className="text-xs text-zinc-500">(never merged by PatchDesk)</span>
        </p>
      )}

      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-zinc-500">Runner</dt>
        <dd>{run.runner ?? "-"}</dd>
        <dt className="text-zinc-500">Models</dt>
        <dd>{run.modelIds.join(", ") || "-"}</dd>
        <dt className="text-zinc-500">Target commit</dt>
        <dd className="font-mono">{run.targetCommitSha?.slice(0, 12) ?? "-"}</dd>
        <dt className="text-zinc-500">Branch</dt>
        <dd className="font-mono">{run.branchName ?? "-"}</dd>
        <dt className="text-zinc-500">Context</dt>
        <dd>
          {run.contextRecipeVersion ?? "-"} · sources: {run.retrievedSourceIds.join(", ") || "none"}
        </dd>
        <dt className="text-zinc-500">Usage</dt>
        <dd>
          {run.inputTokens === null
            ? "not reported"
            : `${run.inputTokens} in / ${run.outputTokens ?? 0} out tokens`}
          {run.costUsd !== null ? ` · $${run.costUsd.toFixed(4)}` : ""}
        </dd>
      </dl>

      {run.steps.length > 0 && (
        <table className="w-full text-left text-xs" data-testid="run-steps">
          <thead className="text-zinc-500">
            <tr>
              <th className="py-1">Step</th>
              <th>Status</th>
              <th>Test outcome</th>
            </tr>
          </thead>
          <tbody>
            {run.steps.map((step) => (
              <tr key={step.key} className="border-t border-zinc-100 dark:border-zinc-800">
                <td className="py-1">{step.name}</td>
                <td>{step.status}</td>
                <td className={step.outcome ? (OUTCOME_STYLES[step.outcome] ?? "") : ""}>
                  {step.outcome ?? "-"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {run.artifacts.length > 0 && (
        <div>
          <p className="mb-1 text-xs text-zinc-500">Artifacts (original, unedited)</p>
          <ul className="list-disc pl-5 text-xs">
            {run.artifacts.map((artifact) => (
              <li key={artifact.id}>
                <a
                  className="underline"
                  href={`/api/runs/${run.id}/artifacts/${artifact.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {artifact.kind}/{artifact.name}
                </a>{" "}
                <span className="text-zinc-500">({artifact.sizeBytes} bytes)</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {run.errors.length > 0 && (
        <ul className="list-disc pl-5 text-xs text-red-700 dark:text-red-300">
          {run.errors.map((error) => (
            <li key={`${error.code}-${error.at}`}>
              {error.code}: {error.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
