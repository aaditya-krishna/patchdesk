import type { Env } from "../env";

/** Who is making a request. Pure module: no Next.js or Auth.js imports, so it is unit-testable. */

export type Role = "developer" | "viewer";

export interface Actor {
  login: string;
  role: Role;
  /** "fixture" means anonymous local fixture mode (labeled in the UI); "service" is the MCP token. */
  source: "github" | "fixture" | "service";
}

export class AuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

const ROLE_RANK: Record<Role, number> = { viewer: 1, developer: 2 };

/** Throws 401 when there is no actor and 403 when the actor's role is too low. */
export function requireRole(actor: Actor | null, minimum: Role): Actor {
  if (!actor) {
    throw new AuthError(401, "Authentication required");
  }
  if (ROLE_RANK[actor.role] < ROLE_RANK[minimum]) {
    throw new AuthError(403, `This action requires the ${minimum} role`);
  }
  return actor;
}

function parseLogins(value: string | undefined): Set<string> {
  return new Set(
    (value ?? "")
      .split(",")
      .map((login) => login.trim().toLowerCase())
      .filter((login) => login.length > 0),
  );
}

/**
 * Maps a GitHub login to a role using the env allowlists. Evaluated on every
 * request, so removing a login from the env revokes access immediately.
 * Returns null for logins on neither list.
 */
export function roleForLogin(login: string, env: Env = process.env): Role | null {
  const normalized = login.trim().toLowerCase();
  if (parseLogins(env["PATCHDESK_DEVELOPER_LOGINS"]).has(normalized)) {
    return "developer";
  }
  if (parseLogins(env["PATCHDESK_VIEWER_LOGINS"]).has(normalized)) {
    return "viewer";
  }
  return null;
}

export class FixtureModeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FixtureModeError";
  }
}

/**
 * True only when PATCHDESK_FIXTURE_MODE is exactly "true". Throws in
 * production so a misconfigured deployment fails loudly instead of serving
 * anonymous access.
 */
export function isFixtureMode(env: Env = process.env): boolean {
  const enabled = env["PATCHDESK_FIXTURE_MODE"] === "true";
  if (enabled && env["NODE_ENV"] === "production") {
    throw new FixtureModeError("PATCHDESK_FIXTURE_MODE=true is refused when NODE_ENV=production");
  }
  return enabled;
}

export const FIXTURE_ACTOR: Actor = {
  login: "fixture-developer",
  role: "developer",
  source: "fixture",
};
