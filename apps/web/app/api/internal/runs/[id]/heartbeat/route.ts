import { HeartbeatRequestSchema } from "@patchdesk/shared";

import { handleRouteError, parseJsonBody } from "@/lib/api/http";
import { requireWorker } from "@/lib/auth/worker-token";
import { heartbeat } from "@/lib/services/runs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireWorker(request);
    const { workerId, leaseSeconds } = await parseJsonBody(request, HeartbeatRequestSchema);
    const { id } = await context.params;
    const leaseExpiresAt = await heartbeat(id, workerId, leaseSeconds);
    return Response.json({ leaseExpiresAt: leaseExpiresAt.toISOString() });
  } catch (error) {
    return handleRouteError(error);
  }
}
