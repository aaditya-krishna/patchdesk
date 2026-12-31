import { RunResponseSchema } from "@patchdesk/shared";

import { handleRouteError, jsonResponse } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/services/errors";
import { getRunDetail } from "@/lib/services/runs";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    const { id } = await context.params;
    const run = await getRunDetail(id);
    if (!run) {
      throw new NotFoundError(`Run ${id} not found`);
    }
    return jsonResponse(RunResponseSchema, { run });
  } catch (error) {
    return handleRouteError(error);
  }
}
