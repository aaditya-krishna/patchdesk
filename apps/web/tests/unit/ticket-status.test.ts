import { TICKET_STATUSES, type TicketStatus } from "@patchdesk/shared";
import { describe, expect, it } from "vitest";

import { isLegalTicketTransition } from "@/lib/services/ticket-status";

/** Expected lifecycle, written independently of TICKET_TRANSITIONS so a table edit fails a test. */
const LEGAL = new Set<string>([
  "new->triaged",
  "new->closed",
  "triaged->awaiting_approval",
  "triaged->closed",
  "awaiting_approval->in_investigation",
  "awaiting_approval->triaged",
  "awaiting_approval->closed",
  "in_investigation->awaiting_approval",
  "in_investigation->triaged",
  "in_investigation->resolved",
  "in_investigation->closed",
  "resolved->triaged",
  "resolved->closed",
  "closed->new",
]);

const pairs: [TicketStatus, TicketStatus][] = TICKET_STATUSES.flatMap((from) =>
  TICKET_STATUSES.map((to): [TicketStatus, TicketStatus] => [from, to]),
);

describe("ticket transition matrix", () => {
  it.each(pairs)("%s -> %s", (from, to) => {
    expect(isLegalTicketTransition(from, to)).toBe(LEGAL.has(`${from}->${to}`));
  });

  it("never allows a self-transition", () => {
    for (const status of TICKET_STATUSES) {
      expect(isLegalTicketTransition(status, status)).toBe(false);
    }
  });

  it("only reaches in_investigation through awaiting_approval", () => {
    const sources = TICKET_STATUSES.filter((from) =>
      isLegalTicketTransition(from, "in_investigation"),
    );
    expect(sources).toEqual(["awaiting_approval"]);
  });
});
