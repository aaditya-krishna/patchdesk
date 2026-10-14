import { afterEach, describe, expect, it, vi } from "vitest";

import { actorFromServiceToken, MCP_SERVICE_ACTOR } from "@/lib/auth/service-token";

const TOKEN = "t".repeat(40);
const env = { PATCHDESK_MCP_TOKEN: TOKEN };

describe("actorFromServiceToken", () => {
  it("returns the read-only service actor for the configured token", () => {
    expect(actorFromServiceToken(`Bearer ${TOKEN}`, env)).toEqual(MCP_SERVICE_ACTOR);
    expect(MCP_SERVICE_ACTOR.role).toBe("viewer");
  });

  it("rejects a wrong, missing, or malformed token", () => {
    expect(actorFromServiceToken(`Bearer ${"x".repeat(40)}`, env)).toBeNull();
    expect(actorFromServiceToken(`Bearer ${TOKEN}extra`, env)).toBeNull();
    expect(actorFromServiceToken(null, env)).toBeNull();
    expect(actorFromServiceToken(TOKEN, env)).toBeNull();
    expect(actorFromServiceToken(`Basic ${TOKEN}`, env)).toBeNull();
  });

  it("is disabled when no token, or a too-short token, is configured", () => {
    expect(actorFromServiceToken(`Bearer ${TOKEN}`, {})).toBeNull();
    expect(actorFromServiceToken("Bearer short", { PATCHDESK_MCP_TOKEN: "short" })).toBeNull();
  });
});

// MOCKS: request headers and the Auth.js module, so getActor's precedence rules run in Node.
const requestHeaders = new Headers();
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(requestHeaders) }));
vi.mock("@/lib/auth/config", () => ({ auth: () => Promise.resolve(null) }));

describe("getActor precedence", () => {
  afterEach(() => {
    requestHeaders.delete("authorization");
    vi.unstubAllEnvs();
  });

  it("never falls back to fixture access when a bearer token is wrong", async () => {
    vi.stubEnv("PATCHDESK_FIXTURE_MODE", "true");
    vi.stubEnv("PATCHDESK_MCP_TOKEN", TOKEN);
    requestHeaders.set("authorization", `Bearer ${"w".repeat(40)}`);
    const { getActor } = await import("@/lib/auth/session");
    expect(await getActor()).toBeNull();
  });

  it("returns the service actor for the right token, even in fixture mode", async () => {
    vi.stubEnv("PATCHDESK_FIXTURE_MODE", "true");
    vi.stubEnv("PATCHDESK_MCP_TOKEN", TOKEN);
    requestHeaders.set("authorization", `Bearer ${TOKEN}`);
    const { getActor } = await import("@/lib/auth/session");
    expect(await getActor()).toEqual(MCP_SERVICE_ACTOR);
  });

  it("uses the fixture actor for requests without a bearer token in fixture mode", async () => {
    vi.stubEnv("PATCHDESK_FIXTURE_MODE", "true");
    const { getActor } = await import("@/lib/auth/session");
    expect((await getActor())?.source).toBe("fixture");
  });
});
