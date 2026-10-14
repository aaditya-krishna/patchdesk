import {
  SearchResolvedTicketsQuerySchema,
  SearchResolvedTicketsResponseSchema,
} from "@patchdesk/shared";

import { handleRouteError, jsonResponse, parseQuery } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { searchResolvedTickets } from "@/lib/services/resolved-tickets";

export async function GET(request: Request): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    const { query, limit } = parseQuery(request, SearchResolvedTicketsQuerySchema);
    return jsonResponse(
      SearchResolvedTicketsResponseSchema,
      await searchResolvedTickets(query, limit),
    );
  } catch (error) {
    return handleRouteError(error);
  }
}
