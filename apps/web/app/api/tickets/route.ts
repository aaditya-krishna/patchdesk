import {
  CreateTicketRequestSchema,
  ListTicketsResponseSchema,
  TicketResponseSchema,
} from "@patchdesk/shared";

import { handleRouteError, jsonResponse, parseJsonBody } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { createTicket, listTickets } from "@/lib/services/tickets";

export async function GET(): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    return jsonResponse(ListTicketsResponseSchema, { tickets: await listTickets() });
  } catch (error) {
    return handleRouteError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const actor = requireRole(await getActor(), "developer");
    const input = await parseJsonBody(request, CreateTicketRequestSchema);
    const ticket = await createTicket(input, actor);
    return jsonResponse(TicketResponseSchema, { ticket }, 201);
  } catch (error) {
    return handleRouteError(error);
  }
}
