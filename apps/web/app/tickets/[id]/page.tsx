import { notFound } from "next/navigation";
import type { ReactElement } from "react";

import { ApproveButton } from "@/components/approve-button";
import { StatusBadge } from "@/components/badges";
import { RunPanel } from "@/components/run-panel";
import { TriagePanel } from "@/components/triage-panel";
import { requirePageActor } from "@/lib/auth/page";
import { getSources } from "@/lib/services/knowledge";
import { getRunDetail, listRunsForTicket } from "@/lib/services/runs";
import { getTicket } from "@/lib/services/tickets";

export const dynamic = "force-dynamic";

export default async function TicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactElement> {
  const actor = await requirePageActor();
  const { id } = await params;
  const ticket = await getTicket(id);
  if (!ticket) {
    notFound();
  }
  const { found: citedSources } = await getSources(ticket.triage?.result.evidenceSourceIds ?? []);
  const runSummaries = await listRunsForTicket(ticket.id);
  const runs = (
    await Promise.all(runSummaries.slice(0, 5).map((run) => getRunDetail(run.id)))
  ).filter((run) => run !== null);
  return (
    <article className="space-y-6">
      <header>
        <div className="mb-1 flex items-center gap-3">
          <h1 className="text-xl font-semibold" data-testid="ticket-title">
            {ticket.title}
          </h1>
          <StatusBadge status={ticket.status} />
        </div>
        <p className="text-xs text-zinc-500">
          Created by {ticket.createdBy} at {ticket.createdAt}
          {ticket.reporter ? ` · Reported by ${ticket.reporter}` : ""}
        </p>
      </header>
      <section aria-labelledby="report-heading">
        <h2 id="report-heading" className="mb-2 text-base font-semibold">
          Report
        </h2>
        {/* Rendered as text, never HTML: ticket content is untrusted. */}
        <pre
          data-testid="ticket-body"
          className="rounded-lg border border-zinc-200 bg-white p-4 text-sm whitespace-pre-wrap dark:border-zinc-800 dark:bg-zinc-900"
        >
          {ticket.body}
        </pre>
      </section>
      <TriagePanel ticket={ticket} citedSources={citedSources} />
      <section aria-labelledby="runs-heading" className="space-y-3">
        <h2 id="runs-heading" className="text-base font-semibold">
          Investigation
        </h2>
        {ticket.status === "awaiting_approval" && actor.role === "developer" && (
          <ApproveButton ticketId={ticket.id} />
        )}
        {ticket.status === "awaiting_approval" && actor.role !== "developer" && (
          <p className="text-sm text-zinc-500">Awaiting approval by a developer.</p>
        )}
        {runs.length === 0 ? (
          <p className="text-sm text-zinc-600 dark:text-zinc-400" data-testid="no-runs">
            No investigation runs yet.
          </p>
        ) : (
          runs.map((run) => <RunPanel key={run.id} initial={run} />)
        )}
      </section>
    </article>
  );
}
