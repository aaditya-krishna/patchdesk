import { handleRouteError } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/services/errors";
import { getArtifactContent } from "@/lib/services/runs";

/**
 * Returns an artifact's original content. Always served as plain text with
 * nosniff, whatever was recorded, so a log or diff can never render as HTML.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string; artifactId: string }> },
): Promise<Response> {
  try {
    requireRole(await getActor(), "viewer");
    const { id, artifactId } = await context.params;
    const artifact = await getArtifactContent(id, artifactId);
    if (!artifact) {
      throw new NotFoundError(`Artifact ${artifactId} not found`);
    }
    return new Response(artifact.content, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
      },
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
