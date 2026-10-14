import { ErrorResponseSchema } from "@patchdesk/shared";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { handleRouteError, jsonResponse, ValidationError } from "@/lib/api/http";
import { AuthError } from "@/lib/auth/actor";
import { ConflictError, IllegalTransitionError, NotFoundError } from "@/lib/services/errors";

async function errorOf(response: Response): Promise<{ status: number; code: string }> {
  const body = ErrorResponseSchema.parse(await response.json());
  return { status: response.status, code: body.error.code };
}

describe("handleRouteError", () => {
  it.each([
    [new AuthError(401, "no"), 401, "unauthorized"],
    [new AuthError(403, "no"), 403, "forbidden"],
    [new ValidationError("bad"), 400, "validation_error"],
    [new NotFoundError("missing"), 404, "not_found"],
    [new IllegalTransitionError("ticket", "new", "resolved"), 409, "illegal_transition"],
    [new ConflictError("race"), 409, "conflict"],
  ] as const)("maps %o to %i %s", async (error, status, code) => {
    expect(await errorOf(handleRouteError(error))).toEqual({ status, code });
  });

  it("hides unknown error details behind a generic 500", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = handleRouteError(new Error("db password is hunter2"));
    const body = ErrorResponseSchema.parse(await response.json());
    expect(response.status).toBe(500);
    expect(body.error).toEqual({ code: "internal_error", message: "Internal server error" });
    spy.mockRestore();
  });
});

describe("jsonResponse", () => {
  it("refuses to send a body that does not match its schema", () => {
    const schema = z.strictObject({ id: z.string() });
    expect(() => jsonResponse(schema, { id: 1 } as unknown as { id: string })).toThrow();
  });
});
