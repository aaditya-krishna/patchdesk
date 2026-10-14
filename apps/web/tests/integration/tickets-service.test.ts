import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { Actor } from "@/lib/auth/actor";
import { disconnectDb, getDb } from "@/lib/db/client";
import { ConflictError, IllegalTransitionError, NotFoundError } from "@/lib/services/errors";
import { createTicket, transitionTicket, triageTicket } from "@/lib/services/tickets";
import type { TriageAdapter } from "@/lib/services/triage";

import { resetDb } from "./helpers";

const actor: Actor = { login: "dev-user", role: "developer", source: "github" };
const input = { title: "Login fails", body: "Clicking login shows an error page." };

/** MOCK adapter: always returns output that fails TriageResultSchema. */
const invalidAdapter: TriageAdapter = {
  kind: "claude",
  model: "mock-invalid",
  triage: () =>
    Promise.resolve({ output: { category: "bug" }, usage: null, servedModel: "mock-invalid" }),
};

beforeEach(async () => {
  await resetDb();
});

afterAll(async () => {
  await disconnectDb();
});

describe("createTicket", () => {
  it("leaves the ticket in `new` with no triage when no adapter is configured", async () => {
    const ticket = await createTicket(input, actor, { triageAdapter: null });
    expect(ticket.status).toBe("new");
    expect(ticket.triage).toBeNull();
  });
});

describe("triageTicket", () => {
  it("records a failure and never stores partial output", async () => {
    const created = await createTicket(input, actor, { triageAdapter: null });
    const ticket = await triageTicket(created.id, invalidAdapter);
    expect(ticket.status).toBe("new");
    expect(ticket.triage).toBeNull();
    expect(ticket.triageError?.code).toBe("invalid_output");
    const row = await getDb().ticket.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.triage).toBeNull();
    expect(row.triageAdapter).toBeNull();
  });
});

describe("transitionTicket", () => {
  it("applies a legal transition", async () => {
    const created = await createTicket(input, actor, { triageAdapter: null });
    await transitionTicket(created.id, "triaged");
    const row = await getDb().ticket.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.status).toBe("triaged");
  });

  it("rejects an illegal transition and leaves the status unchanged", async () => {
    const created = await createTicket(input, actor, { triageAdapter: null });
    await expect(transitionTicket(created.id, "resolved")).rejects.toBeInstanceOf(
      IllegalTransitionError,
    );
    const row = await getDb().ticket.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.status).toBe("new");
  });

  it("throws NotFoundError for a missing ticket", async () => {
    await expect(
      transitionTicket("11111111-1111-4111-8111-111111111111", "triaged"),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("lets exactly one of two concurrent transitions win", async () => {
    const created = await createTicket(input, actor, { triageAdapter: null });
    const results = await Promise.allSettled([
      transitionTicket(created.id, "triaged"),
      transitionTicket(created.id, "triaged"),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const reason = (rejected[0] as PromiseRejectedResult).reason as unknown;
    // The loser either lost the compare-and-set or read the winner's new status.
    expect(reason instanceof ConflictError || reason instanceof IllegalTransitionError).toBe(true);
  });
});
