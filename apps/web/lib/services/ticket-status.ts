import type { TicketStatus } from "@patchdesk/shared";

/**
 * Legal ticket status transitions. This table is the only definition of the
 * ticket lifecycle; `transitionTicket()` enforces it for every status change.
 * Self-transitions are illegal (re-triage updates triage fields, not status).
 */
export const TICKET_TRANSITIONS: Readonly<Record<TicketStatus, readonly TicketStatus[]>> = {
  new: ["triaged", "closed"],
  triaged: ["awaiting_approval", "closed"],
  // Back to triaged when the developer decides more information is needed.
  awaiting_approval: ["in_investigation", "triaged", "closed"],
  // A run that ends in needs_information/failed returns the ticket for a new decision.
  in_investigation: ["awaiting_approval", "triaged", "resolved", "closed"],
  // Reopened when the fix turns out not to hold.
  resolved: ["triaged", "closed"],
  // Reopened tickets start over.
  closed: ["new"],
};

export function isLegalTicketTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TICKET_TRANSITIONS[from].includes(to);
}
