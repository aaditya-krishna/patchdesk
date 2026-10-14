import type { Ticket } from "@patchdesk/shared";
import type { ReactElement } from "react";

import { AdapterBadge } from "./badges";

function List({ items, empty }: { items: string[]; empty: string }): ReactElement {
  if (items.length === 0) {
    return <>{empty}</>;
  }
  return (
    <ul className="list-disc pl-5">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

export interface CitedSource {
  id: string;
  title: string;
  sourcePath: string;
}

export function TriagePanel({
  ticket,
  citedSources = [],
}: {
  ticket: Ticket;
  citedSources?: CitedSource[];
}): ReactElement {
  const { triage, triageError } = ticket;
  return (
    <section
      aria-labelledby="triage-heading"
      className="rounded-lg border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="mb-3 flex items-center gap-2">
        <h2 id="triage-heading" className="text-base font-semibold">
          Triage
        </h2>
        {triage && <AdapterBadge adapter={triage.adapter} />}
      </div>

      {triageError && (
        <p
          role="alert"
          className="mb-3 rounded bg-red-50 p-2 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
        >
          Last triage attempt failed ({triageError.code}): {triageError.message}
        </p>
      )}

      {!triage ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400" data-testid="triage-not-run">
          Triage has not run for this ticket.
        </p>
      ) : (
        <dl
          className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2 text-sm"
          data-testid="triage-result"
        >
          <dt className="text-zinc-500">Category</dt>
          <dd data-testid="triage-category">{triage.result.category.replaceAll("_", " ")}</dd>
          <dt className="text-zinc-500">Severity</dt>
          <dd>{triage.result.severity}</dd>
          <dt className="text-zinc-500">Summary</dt>
          <dd>{triage.result.summary}</dd>
          <dt className="text-zinc-500">Confidence</dt>
          <dd>{Math.round(triage.result.confidence * 100)}%</dd>
          <dt className="text-zinc-500">Evidence</dt>
          <dd>
            {triage.result.evidenceSourceIds.length === 0 ? (
              "No supporting evidence cited."
            ) : (
              <ul className="list-disc pl-5" data-testid="triage-evidence">
                {triage.result.evidenceSourceIds.map((id) => {
                  const source = citedSources.find((item) => item.id === id);
                  return (
                    <li key={id}>
                      {source ? source.title : "(source no longer in corpus)"}{" "}
                      <code className="text-xs text-zinc-500">{id}</code>
                      {source && (
                        <span className="ml-1 text-xs text-zinc-500">({source.sourcePath})</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {triage.result.insufficientEvidence && (
              <span className="ml-2 font-medium text-amber-700 dark:text-amber-300">
                Insufficient evidence for a recommendation.
              </span>
            )}
          </dd>
          <dt className="text-zinc-500">Missing information</dt>
          <dd>
            <List items={triage.result.missingInformation} empty="None identified." />
          </dd>
          <dt className="text-zinc-500">Acceptance criteria</dt>
          <dd>
            <List items={triage.result.acceptanceCriteria} empty="None yet." />
          </dd>
          <dt className="text-zinc-500">Source</dt>
          <dd className="text-zinc-600 dark:text-zinc-400">
            {triage.model} · {new Date(triage.triagedAt).toISOString()}
          </dd>
        </dl>
      )}
    </section>
  );
}
