import { ClaimRequestSchema, ClaimResponseSchema } from "@patchdesk/shared";

import { handleRouteError, jsonResponse, parseJsonBody } from "@/lib/api/http";
import { requireWorker } from "@/lib/auth/worker-token";
import { claimNextRun } from "@/lib/services/runs";

/** Claims the oldest queued run. 204 when nothing is queued. Worker token only. */
export async function POST(request: Request): Promise<Response> {
  try {
    requireWorker(request);
    const { workerId, leaseSeconds } = await parseJsonBody(request, ClaimRequestSchema);
    const claimed = await claimNextRun(workerId, leaseSeconds);
    return claimed
      ? jsonResponse(ClaimResponseSchema, claimed)
      : new Response(null, { status: 204 });
  } catch (error) {
    return handleRouteError(error);
  }
}
