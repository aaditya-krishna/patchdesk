import { createHash, timingSafeEqual } from "node:crypto";

import type { Env } from "../env";
import { AuthError } from "./actor";
import { MIN_SERVICE_TOKEN_LENGTH } from "./service-token";

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Authenticates internal worker endpoints with PATCHDESK_WORKER_TOKEN. This
 * token is separate from the MCP token and from user sessions: it grants only
 * the worker's narrow run operations, never ticket or approval access.
 */
export function requireWorker(request: Request, env: Env = process.env): void {
  const configured = env["PATCHDESK_WORKER_TOKEN"];
  if (!configured || configured.length < MIN_SERVICE_TOKEN_LENGTH) {
    throw new AuthError(401, "Worker authentication is not configured");
  }
  const match = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "");
  if (!match?.[1] || !timingSafeEqual(digest(match[1]), digest(configured))) {
    throw new AuthError(401, "Invalid worker token");
  }
}
