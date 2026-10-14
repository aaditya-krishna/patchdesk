import { createHash, timingSafeEqual } from "node:crypto";

import type { Env } from "../env";
import type { Actor } from "./actor";

/** Minimum token length; shorter configured tokens are rejected as misconfiguration. */
export const MIN_SERVICE_TOKEN_LENGTH = 32;

export const MCP_SERVICE_ACTOR: Actor = {
  login: "mcp-service",
  // Read-only by construction: the viewer role cannot reach any write endpoint.
  role: "viewer",
  source: "service",
};

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

/**
 * Resolves `Authorization: Bearer <token>` against PATCHDESK_MCP_TOKEN.
 * Returns the read-only MCP service actor on a match and null otherwise
 * (no header, wrong token, or no token configured). Comparison is
 * constant-time over fixed-length digests. The token is never logged.
 */
export function actorFromServiceToken(
  authorization: string | null,
  env: Env = process.env,
): Actor | null {
  const configured = env["PATCHDESK_MCP_TOKEN"];
  if (!configured || configured.length < MIN_SERVICE_TOKEN_LENGTH) {
    return null;
  }
  const match = /^Bearer (\S+)$/.exec(authorization ?? "");
  if (!match?.[1]) {
    return null;
  }
  return timingSafeEqual(digest(match[1]), digest(configured)) ? MCP_SERVICE_ACTOR : null;
}

export function hasBearerToken(authorization: string | null): boolean {
  return /^Bearer\s/.test(authorization ?? "");
}
