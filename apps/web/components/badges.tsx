import type { TicketStatus, TriageAdapterKind } from "@patchdesk/shared";
import type { ReactElement } from "react";

const STATUS_STYLES: Record<TicketStatus, string> = {
  new: "bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200",
  triaged: "bg-violet-100 text-violet-800 dark:bg-violet-900/40 dark:text-violet-200",
  awaiting_approval: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200",
  in_investigation: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200",
  resolved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200",
  closed: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

export function StatusBadge({ status }: { status: TicketStatus }): ReactElement {
  return (
    <span
      data-testid="ticket-status"
      className={`inline-flex rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[status]}`}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}

/** Marks output produced by a fixture (not a real model). Required wherever fixture output appears. */
export function AdapterBadge({ adapter }: { adapter: TriageAdapterKind }): ReactElement {
  if (adapter === "fixture") {
    return (
      <span
        data-testid="fixture-badge"
        title="Produced by the deterministic fixture adapter, not a model"
        className="inline-flex rounded border border-amber-500 px-1.5 py-0.5 text-xs font-semibold tracking-wide text-amber-700 uppercase dark:text-amber-300"
      >
        fixture
      </span>
    );
  }
  return (
    <span className="inline-flex rounded border border-zinc-400 px-1.5 py-0.5 text-xs font-medium text-zinc-600 dark:text-zinc-300">
      {adapter}
    </span>
  );
}
