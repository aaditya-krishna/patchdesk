import Link from "next/link";
import type { ReactElement } from "react";

import { AdapterBadge, StatusBadge } from "@/components/badges";
import { requirePageActor } from "@/lib/auth/page";
import { listTickets } from "@/lib/services/tickets";

export const dynamic = "force-dynamic";

export default async function InboxPage(): Promise<ReactElement> {
  const actor = await requirePageActor();
  const tickets = await listTickets();
  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Ticket inbox</h1>
        {actor.role === "developer" && (
          <Link
            href="/tickets/new"
            className="rounded bg-zinc-900 px-3 py-1.5 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            New ticket
          </Link>
        )}
      </div>
      {tickets.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">No tickets yet.</p>
      ) : (
        <ul
          data-testid="ticket-list"
          className="divide-y divide-zinc-200 rounded-lg border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900"
        >
          {tickets.map((ticket) => (
            <li key={ticket.id} className="flex items-center gap-3 px-4 py-3">
              <Link href={`/tickets/${ticket.id}`} className="flex-1 font-medium hover:underline">
                {ticket.title}
              </Link>
              {ticket.category && (
                <span className="text-xs text-zinc-500">
                  {ticket.category.replaceAll("_", " ")}
                </span>
              )}
              {ticket.triageAdapter && <AdapterBadge adapter={ticket.triageAdapter} />}
              <StatusBadge status={ticket.status} />
              <time className="w-40 text-right text-xs text-zinc-500" dateTime={ticket.createdAt}>
                {ticket.createdAt.slice(0, 16).replace("T", " ")} UTC
              </time>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
