import "server-only";

import {
  TriageErrorSchema,
  TriageResultSchema,
  TriageAdapterKindSchema,
  type CreateTicketRequest,
  type Ticket,
  type TicketStatus,
  type TicketSummary,
} from "@patchdesk/shared";

import type { Actor } from "../auth/actor";
import { getDb } from "../db/client";
import { Prisma, type Ticket as TicketRow } from "../db/generated/prisma/client";
import { ConflictError, IllegalTransitionError, NotFoundError } from "./errors";
import { isLegalTicketTransition } from "./ticket-status";
import { getTriageRetriever, ticketQuery, type Retriever } from "./retrieval";
import { getTriageAdapter, runTriage, type TriageAdapter, type TriageEvidence } from "./triage";

/** Sources offered to triage as evidence. */
const TRIAGE_EVIDENCE_LIMIT = 5;

type Db = Prisma.TransactionClient | ReturnType<typeof getDb>;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toTicket(row: TicketRow): Ticket {
  const triage =
    row.triage !== null && row.triageAdapter && row.triageModel && row.triagedAt
      ? {
          result: TriageResultSchema.parse(row.triage),
          adapter: TriageAdapterKindSchema.parse(row.triageAdapter),
          model: row.triageModel,
          triagedAt: row.triagedAt.toISOString(),
        }
      : null;
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    reporter: row.reporter,
    status: row.status,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    triage,
    triageError: row.triageError === null ? null : TriageErrorSchema.parse(row.triageError),
  };
}

/**
 * The only function that changes a ticket's status. Rejects transitions not in
 * TICKET_TRANSITIONS, and uses a compare-and-set update so two concurrent
 * transitions cannot both succeed.
 */
export async function transitionTicket(
  id: string,
  to: TicketStatus,
  options: { db?: Db } = {},
): Promise<TicketStatus> {
  const db = options.db ?? getDb();
  const current = await db.ticket.findUnique({ where: { id }, select: { status: true } });
  if (!current) {
    throw new NotFoundError(`Ticket ${id} not found`);
  }
  if (!isLegalTicketTransition(current.status, to)) {
    throw new IllegalTransitionError("ticket", current.status, to);
  }
  const updated = await db.ticket.updateMany({
    where: { id, status: current.status },
    data: { status: to },
  });
  if (updated.count !== 1) {
    throw new ConflictError(`Ticket ${id} changed status concurrently`);
  }
  return to;
}

/**
 * Runs triage for a ticket and stores the validated result (moving a `new`
 * ticket to `triaged`), or records the failure and leaves the status alone.
 * With a retriever, the top sources are offered as evidence; without one,
 * triage runs with no evidence and must report that it is insufficient.
 */
export async function triageTicket(
  id: string,
  adapter: TriageAdapter,
  retriever: Retriever | null = null,
): Promise<Ticket> {
  const db = getDb();
  const row = await db.ticket.findUnique({ where: { id } });
  if (!row) {
    throw new NotFoundError(`Ticket ${id} not found`);
  }
  const evidence: TriageEvidence[] = retriever
    ? (await retriever.search(ticketQuery(row), TRIAGE_EVIDENCE_LIMIT)).map((source) => ({
        sourceId: source.sourceId,
        title: source.title,
        excerpt: source.excerpt,
      }))
    : [];
  const outcome = await runTriage(adapter, { title: row.title, body: row.body, evidence });
  // IDs and counts only: ticket text may be sensitive and is never logged.
  console.info(
    `[triage] ticket=${id} adapter=${adapter.kind}:${adapter.model} retriever=${retriever?.name ?? "none"} ` +
      `sources=${evidence.map((item) => item.sourceId).join(",") || "-"} ok=${outcome.ok} attempts=${outcome.attempts}`,
  );

  await db.$transaction(async (tx) => {
    if (outcome.ok) {
      await tx.ticket.update({
        where: { id },
        data: {
          triage: outcome.result,
          triageAdapter: adapter.kind,
          triageModel: adapter.model,
          triagedAt: new Date(),
          triageError: Prisma.DbNull,
        },
      });
      if (row.status === "new") {
        await transitionTicket(id, "triaged", { db: tx });
        // A bug is eligible for a patch investigation; the developer decides whether to approve it.
        if (outcome.result.category === "bug") {
          await transitionTicket(id, "awaiting_approval", { db: tx });
        }
      }
    } else {
      await tx.ticket.update({ where: { id }, data: { triageError: outcome.error } });
    }
  });

  return getTicketOrThrow(id);
}

export interface CreateTicketDeps {
  /** Defaults to the adapter chosen by PATCHDESK_TRIAGE_ADAPTER (null = skip triage). */
  triageAdapter?: TriageAdapter | null;
  /** Defaults to the retriever chosen by PATCHDESK_RETRIEVER (null = no evidence). */
  retriever?: Retriever | null;
}

/** Creates a ticket, then triages it if an adapter is configured. */
export async function createTicket(
  input: CreateTicketRequest,
  actor: Actor,
  deps: CreateTicketDeps = {},
): Promise<Ticket> {
  const adapter = deps.triageAdapter === undefined ? getTriageAdapter() : deps.triageAdapter;
  const row = await getDb().ticket.create({
    data: {
      title: input.title,
      body: input.body,
      reporter: input.reporter ?? null,
      createdBy: actor.login,
    },
  });
  if (!adapter) {
    return toTicket(row);
  }
  const retriever = deps.retriever === undefined ? getTriageRetriever() : deps.retriever;
  return triageTicket(row.id, adapter, retriever);
}

export async function getTicket(id: string): Promise<Ticket | null> {
  if (!UUID_PATTERN.test(id)) {
    return null;
  }
  const row = await getDb().ticket.findUnique({ where: { id } });
  return row ? toTicket(row) : null;
}

async function getTicketOrThrow(id: string): Promise<Ticket> {
  const ticket = await getTicket(id);
  if (!ticket) {
    throw new NotFoundError(`Ticket ${id} not found`);
  }
  return ticket;
}

/** Newest first. Bounded: version 1 has no pagination, so cap the result. */
export async function listTickets(limit = 200): Promise<TicketSummary[]> {
  const rows = await getDb().ticket.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(Math.max(limit, 1), 500),
  });
  return rows.map((row) => {
    const ticket = toTicket(row);
    return {
      id: ticket.id,
      title: ticket.title,
      status: ticket.status,
      createdBy: ticket.createdBy,
      createdAt: ticket.createdAt,
      category: ticket.triage?.result.category ?? null,
      triageAdapter: ticket.triage?.adapter ?? null,
    };
  });
}
