import { ArtifactUploadSchema } from "@patchdesk/shared";

import { handleRouteError, parseJsonBody } from "@/lib/api/http";
import { requireWorker } from "@/lib/auth/worker-token";
import { recordArtifact } from "@/lib/services/runs";

/** Idempotent upsert of one artifact, keyed by (run, kind, name). */
export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    requireWorker(request);
    const { workerId, ...artifact } = await parseJsonBody(request, ArtifactUploadSchema);
    const { id } = await context.params;
    return Response.json(await recordArtifact(id, workerId, artifact));
  } catch (error) {
    return handleRouteError(error);
  }
}
