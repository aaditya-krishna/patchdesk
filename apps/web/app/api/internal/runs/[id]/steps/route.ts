import { StepReportSchema } from "@patchdesk/shared";

import { handleRouteError, parseJsonBody } from "@/lib/api/http";
import { requireWorker } from "@/lib/auth/worker-token";
import { recordStep } from "@/lib/services/runs";

/** Idempotent upsert of one step, keyed by (run, step key). */
export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireWorker(request);
    const { workerId, ...step } = await parseJsonBody(request, StepReportSchema);
    const { id } = await context.params;
    await recordStep(id, workerId, step);
    return Response.json({ ok: true });
  } catch (error) {
    return handleRouteError(error);
  }
}
