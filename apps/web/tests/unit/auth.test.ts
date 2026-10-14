import { describe, expect, it } from "vitest";

import {
  AuthError,
  FIXTURE_ACTOR,
  FixtureModeError,
  isFixtureMode,
  requireRole,
  roleForLogin,
  type Actor,
} from "@/lib/auth/actor";

const viewer: Actor = { login: "v", role: "viewer", source: "github" };
const developer: Actor = { login: "d", role: "developer", source: "github" };

function authStatus(fn: () => unknown): number | null {
  try {
    fn();
    return null;
  } catch (error) {
    return error instanceof AuthError ? error.status : -1;
  }
}

describe("requireRole", () => {
  it("rejects anonymous with 401", () => {
    expect(authStatus(() => requireRole(null, "viewer"))).toBe(401);
  });

  it("rejects a viewer on developer actions with 403", () => {
    expect(authStatus(() => requireRole(viewer, "developer"))).toBe(403);
  });

  it("allows sufficient roles", () => {
    expect(requireRole(viewer, "viewer")).toBe(viewer);
    expect(requireRole(developer, "viewer")).toBe(developer);
    expect(requireRole(developer, "developer")).toBe(developer);
  });
});

describe("roleForLogin", () => {
  const env = { PATCHDESK_DEVELOPER_LOGINS: "Alice, bob", PATCHDESK_VIEWER_LOGINS: "carol" };

  it("maps allowlisted logins case-insensitively", () => {
    expect(roleForLogin("alice", env)).toBe("developer");
    expect(roleForLogin("BOB", env)).toBe("developer");
    expect(roleForLogin("carol", env)).toBe("viewer");
  });

  it("refuses logins on neither list, and empty lists grant nothing", () => {
    expect(roleForLogin("mallory", env)).toBeNull();
    expect(roleForLogin("", { PATCHDESK_DEVELOPER_LOGINS: "" })).toBeNull();
  });
});

describe("isFixtureMode", () => {
  it("is enabled only by the exact value 'true'", () => {
    expect(isFixtureMode({ PATCHDESK_FIXTURE_MODE: "true", NODE_ENV: "development" })).toBe(true);
    expect(isFixtureMode({ PATCHDESK_FIXTURE_MODE: "1" })).toBe(false);
    expect(isFixtureMode({ PATCHDESK_FIXTURE_MODE: "TRUE" })).toBe(false);
    expect(isFixtureMode({})).toBe(false);
  });

  it("is refused in production", () => {
    expect(() => isFixtureMode({ PATCHDESK_FIXTURE_MODE: "true", NODE_ENV: "production" })).toThrow(
      FixtureModeError,
    );
    expect(isFixtureMode({ PATCHDESK_FIXTURE_MODE: "false", NODE_ENV: "production" })).toBe(false);
  });

  it("uses a clearly labeled fixture actor", () => {
    expect(FIXTURE_ACTOR).toEqual({
      login: "fixture-developer",
      role: "developer",
      source: "fixture",
    });
  });
});
