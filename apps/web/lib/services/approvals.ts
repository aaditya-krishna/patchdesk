import "server-only";

import type { ApproveResponse } from "@patchdesk/shared";

import type { Actor } from "../auth/actor";
import { getDb } from "../db/client";
import { Prisma } from "../db/generated/prisma/client";
import { ConflictError, IllegalTransitionError, NotFoundError } from "./errors";
import { listRunsForTicket } from "./runs";
import { transitionTicket } from "./tickets";

async function findExisting(
  ticketId: string,
  idempotencyKey: string,
): Promise<ApproveResponse | null> {
  const approval = await getDb().approval.findUnique({
    where: { ticketId_idempotencyKey: { ticketId, idempotencyKey } },
    include: { run: true },
  });
  if (!approval?.run) {
    return null;
  }
  const run = (await listRunsForTicket(ticketId)).find(
    (summary) => summary.id === approval.run?.id,
  );
  if (!run) {
    return null;
  }
  return {
    approval: {
      id: approval.id,
      approvedBy: approval.approvedBy,
      createdAt: approval.createdAt.toISOString(),
    },
    run,
    created: false,
  };
}

/**
 * Approves a patch investigation and queues exactly one run.
 *
 * Exactly-once comes from the database, not the client: the unique
 * (ticketId, idempotencyKey) constraint, the unique AgentRun.approvalId, and
 * the compare-and-set ticket transition (awaiting_approval -> in_investigation)
 * all live in one transaction. A repeated key returns the original approval
 * and run. A different key while a run is active is rejected, because the
 * ticket is no longer awaiting approval.
 */
export async function approveTicket(
  ticketId: string,
  idempotencyKey: string,
  actor: Actor,
  note: string | undefined,
): Promise<ApproveResponse> {
  const existing = await findExisting(ticketId, idempotencyKey);
  if (existing) {
    return existing;
  }
  try {
    const created = await getDb().$transaction(async (tx) => {
      const ticket = await tx.ticket.findUnique({
        where: { id: ticketId },
        select: { status: true },
      });
      if (!ticket) {
        throw new NotFoundError(`Ticket ${ticketId} not found`);
      }
      await transitionTicket(ticketId, "in_investigation", { db: tx });
      const approval = await tx.approval.create({
        data: { ticketId, idempotencyKey, approvedBy: actor.login, note: note ?? null },
      });
      const run = await tx.agentRun.create({ data: { ticketId, approvalId: approval.id } });
      return { approval, run };
    });
    const run = (await listRunsForTicket(ticketId)).find(
      (summary) => summary.id === created.run.id,
    );
    if (!run) {
      throw new Error("Created run not found");
    }
    return {
      approval: {
        id: created.approval.id,
        approvedBy: created.approval.approvedBy,
        createdAt: created.approval.createdAt.toISOString(),
      },
      run,
      created: true,
    };
  } catch (error) {
    // A concurrent request with the same key may have won: return its result.
    const raced =
      error instanceof ConflictError ||
      error instanceof IllegalTransitionError ||
      (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002");
    if (raced) {
      const winner = await findExisting(ticketId, idempotencyKey);
      if (winner) {
        return winner;
      }
    }
    throw error;
  }
}
