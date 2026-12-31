import { CompleteRequestSchema } from "@patchdesk/shared";

import { handleRouteError, parseJsonBody } from "@/lib/api/http";
import { requireWorker } from "@/lib/auth/worker-token";
import { completeRun } from "@/lib/services/runs";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireWorker(request);
    const body = await parseJsonBody(request, CompleteRequestSchema);
    const { id } = await context.params;
    await completeRun(id, body);
    return Response.json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
