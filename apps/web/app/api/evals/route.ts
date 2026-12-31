import { EvalRunsResponseSchema } from "@patchdesk/shared";

import { handleRouteError, jsonResponse } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { listEvalRuns } from "@/lib/services/evals";

export async function GET(): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    return jsonResponse(EvalRunsResponseSchema, { evalRuns: await listEvalRuns() });
  } catch (error) {
    return handleRouteError(error);
  }
}
