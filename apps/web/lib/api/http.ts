import "server-only";

import type { ErrorCode, ErrorResponse } from "@patchdesk/shared";
import type { z } from "zod";

import { AuthError } from "../auth/actor";
import {
  ConflictError,
  IllegalTransitionError,
  NotFoundError,
  UnavailableError,
} from "../services/errors";

export class ValidationError extends Error {
  constructor(
    message: string,
    readonly details: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = "ValidationError";
  }
}

export function errorResponse(
  status: number,
  code: ErrorCode,
  message: string,
  details?: { path: string; message: string }[],
): Response {
  const body: ErrorResponse = { error: { code, message, ...(details ? { details } : {}) } };
  return Response.json(body, { status });
}

/** Validates a response body against its schema before sending it. */
export function jsonResponse<S extends z.ZodType>(
  schema: S,
  data: z.input<S>,
  status = 200,
): Response {
  return Response.json(schema.parse(data), { status });
}

/** Validates URL query parameters. Unknown parameters are rejected by strict schemas. */
export function parseQuery<S extends z.ZodType>(request: Request, schema: S): z.output<S> {
  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const parsed = schema.safeParse(params);
  if (!parsed.success) {
    throw new ValidationError(
      "Query parameters failed validation",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

export async function parseJsonBody<S extends z.ZodType>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ValidationError("Request body must be valid JSON");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      "Request body failed validation",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join(".") || "(root)",
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

/** Maps known errors to their HTTP response. Unknown errors become a generic 500. */
export function handleRouteError(error: unknown): Response {
  if (error instanceof AuthError) {
    return errorResponse(
      error.status,
      error.status === 401 ? "unauthorized" : "forbidden",
      error.message,
    );
  }
  if (error instanceof ValidationError) {
    return errorResponse(400, "validation_error", error.message, error.details);
  }
  if (error instanceof NotFoundError) {
    return errorResponse(404, "not_found", error.message);
  }
  if (error instanceof IllegalTransitionError) {
    return errorResponse(409, "illegal_transition", error.message);
  }
  if (error instanceof UnavailableError) {
    return errorResponse(503, "unavailable", error.message);
  }
  if (error instanceof ConflictError) {
    return errorResponse(409, "conflict", error.message);
  }
  // Log the error name and message only: request bodies may contain sensitive ticket text.
  const name = error instanceof Error ? error.name : "UnknownError";
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[api] unhandled ${name}: ${message}`);
  return errorResponse(500, "internal_error", "Internal server error");
}
