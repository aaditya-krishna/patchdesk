import { notFound } from "next/navigation";
import type { ReactElement } from "react";

import { StatusBadge } from "@/components/badges";
import { TriagePanel } from "@/components/triage-panel";
import { requirePageActor } from "@/lib/auth/page";
import { getSources } from "@/lib/services/knowledge";
import { getTicket } from "@/lib/services/tickets";

export const dynamic = "force-dynamic";

export default async function TicketDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<ReactElement> {
  await requirePageActor();
  const { id } = await params;
  const ticket = await getTicket(id);
  if (!ticket) {
    notFound();
  }
  const { found: citedSources } = await getSources(ticket.triage?.result.evidenceSourceIds ?? []);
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
    </article>
  );
}
