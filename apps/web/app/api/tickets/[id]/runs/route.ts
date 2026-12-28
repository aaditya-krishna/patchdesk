import { TicketRunsResponseSchema } from "@patchdesk/shared";

import { handleRouteError, jsonResponse } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/services/errors";
import { listRunsForTicket } from "@/lib/services/runs";
import { getTicket } from "@/lib/services/tickets";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    const { id } = await context.params;
    if (!(await getTicket(id))) {
      throw new NotFoundError(`Ticket ${id} not found`);
    }
    return jsonResponse(TicketRunsResponseSchema, { runs: await listRunsForTicket(id) });
  } catch (error) {
    return handleRouteError(error);
  }
}
