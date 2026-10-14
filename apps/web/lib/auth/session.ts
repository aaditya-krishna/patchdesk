import "server-only";

import { headers } from "next/headers";

import type { Env } from "../env";
import { FIXTURE_ACTOR, isFixtureMode, roleForLogin, type Actor } from "./actor";
import { auth } from "./config";
import { actorFromServiceToken, hasBearerToken } from "./service-token";

/**
 * Resolves the current actor:
 * 1. A bearer token is checked against the MCP service token (read-only
 *    viewer). A request that presents a bearer token is never treated as
 *    anything else, so a wrong token gets 401, not fixture or session access.
 * 2. In fixture mode, every other request is the labeled fixture developer.
 * 3. Otherwise the actor comes from the Auth.js session, and the role is
 *    re-checked against the allowlists.
 */
export async function getActor(): Promise<Actor | null> {
  const authorization = (await headers()).get("authorization");
  if (hasBearerToken(authorization)) {
    return actorFromServiceToken(authorization);
  }
  if (isFixtureMode()) {
    return FIXTURE_ACTOR;
  }
  if (!isGitHubAuthConfigured()) {
    return null;
  }
  const session = await auth();
  const login = (session as { login?: unknown } | null)?.login;
  if (typeof login !== "string") {
    return null;
  }
  const role = roleForLogin(login);
  return role ? { login, role, source: "github" } : null;
}

export function isGitHubAuthConfigured(env: Env = process.env): boolean {
  return Boolean(env["AUTH_GITHUB_ID"] && env["AUTH_GITHUB_SECRET"] && env["AUTH_SECRET"]);
}
