import "server-only";

import { FIXTURE_ACTOR, isFixtureMode, roleForLogin, type Actor } from "./actor";
import { auth } from "./config";
import type { Env } from "../env";

/**
 * Resolves the current actor. In fixture mode every request is the labeled
 * fixture developer; otherwise the actor comes from the Auth.js session, and
 * the role is re-checked against the allowlists.
 */
export async function getActor(): Promise<Actor | null> {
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
