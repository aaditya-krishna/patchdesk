import { TicketResponseSchema } from "@patchdesk/shared";

import { handleRouteError, jsonResponse } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/services/errors";
import { getTicket } from "@/lib/services/tickets";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    const { id } = await context.params;
    const ticket = await getTicket(id);
    if (!ticket) {
      throw new NotFoundError(`Ticket ${id} not found`);
    }
    return jsonResponse(TicketResponseSchema, { ticket });
  } catch (error) {
    return handleRouteError(error);
  }
}
