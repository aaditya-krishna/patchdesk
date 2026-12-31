import { EvalRunResponseSchema } from "@patchdesk/shared";

import { handleRouteError, jsonResponse } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/services/errors";
import { getEvalRun } from "@/lib/services/evals";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    const { id } = await context.params;
    const evalRun = await getEvalRun(id);
    if (!evalRun) {
      throw new NotFoundError(`Eval run ${id} not found`);
    }
    return jsonResponse(EvalRunResponseSchema, { evalRun });
  } catch (error) {
    return handleRouteError(error);
  }
}
