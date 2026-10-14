/**
 * Seeds demo tickets and ingests the knowledge corpus. Idempotent: rows use fixed IDs and are created only if
 * missing, so running it twice leaves the same row counts.
 *
 * Run with `pnpm db:seed` (resolves the `react-server` condition so the
 * `server-only` marker imports cleanly outside Next.js).
 */
import "dotenv/config";

import { ingestKnowledge } from "../apps/web/scripts/ingest-knowledge";
import { disconnectDb, getDb } from "../apps/web/lib/db/client";
import { fixtureTriageAdapter } from "../apps/web/lib/services/triage/fixture";
import { triageTicket } from "../apps/web/lib/services/tickets";

const DEMO_TICKETS = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    title: "Completing a task in a filtered view removes it from the wrong list",
    body: [
      "Steps:",
      "1. Filter the board by the label 'urgent'.",
      "2. Mark the second task as complete.",
      "Expected: that task is marked complete.",
      "Actual: the first task in the unfiltered list is marked complete instead.",
      "Version 1.4.2, Chrome.",
    ].join("\n"),
    reporter: "Demo customer A",
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    title: "It would be nice to export tasks as CSV",
    body: "Feature request: please add a CSV export for tasks so we can share them with finance.",
    reporter: "Demo customer B",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    title: "Something is off with due dates",
    body: "Dates look weird sometimes. Not sure when it started.",
    reporter: null,
  },
] as const;

async function main(): Promise<void> {
  const db = getDb();
  for (const ticket of DEMO_TICKETS) {
    await db.ticket.upsert({
      where: { id: ticket.id },
      create: { ...ticket, createdBy: "seed" },
      update: {},
    });
    const row = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
    if (row.triage === null) {
      await triageTicket(ticket.id, fixtureTriageAdapter);
    }
  }
  const count = await db.ticket.count({ where: { createdBy: "seed" } });
  console.log(`Seed complete: ${count} demo tickets (triage: fixture adapter).`);
  const report = await ingestKnowledge();
  console.log("Knowledge ingest:", JSON.stringify(report));
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void disconnectDb();
  });
