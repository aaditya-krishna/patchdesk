import {
  ApproveRequestSchema,
  ApproveResponseSchema,
  IdempotencyKeySchema,
} from "@patchdesk/shared";

import { handleRouteError, jsonResponse, parseJsonBody, ValidationError } from "@/lib/api/http";
import { requireRole } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { approveTicket } from "@/lib/services/approvals";
import { NotFoundError } from "@/lib/services/errors";
import { getTicket } from "@/lib/services/tickets";

/**
 * Approves a patch investigation. Requires an Idempotency-Key header: the same
 * key always returns the same approval and run (200), a new approval is 201.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const actor = requireRole(await getActor(), "developer");
    const key = IdempotencyKeySchema.safeParse(request.headers.get("idempotency-key"));
    if (!key.success) {
      throw new ValidationError(
        "Idempotency-Key header is required (8-100 characters of A-Z, a-z, 0-9, _ or -)",
      );
    }
    const { note } = await parseJsonBody(request, ApproveRequestSchema);
    const { id } = await context.params;
    if (!(await getTicket(id))) {
      throw new NotFoundError(`Ticket ${id} not found`);
    }
    const result = await approveTicket(id, key.data, actor, note);
    return jsonResponse(ApproveResponseSchema, result, result.created ? 201 : 200);
  } catch (error) {
    return handleRouteError(error);
  }
}
