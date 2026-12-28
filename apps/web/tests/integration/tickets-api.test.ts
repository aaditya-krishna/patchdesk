import {
  ErrorResponseSchema,
  ListTicketsResponseSchema,
  TicketResponseSchema,
} from "@patchdesk/shared";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as getTicketRoute } from "@/app/api/tickets/[id]/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/tickets/route";
import type { Actor } from "@/lib/auth/actor";
import { getActor } from "@/lib/auth/session";
import { disconnectDb } from "@/lib/db/client";

import { jsonRequest, resetDb } from "./helpers";

// MOCK: the session lookup only. Role enforcement (requireRole) stays real.
vi.mock("@/lib/auth/session", () => ({ getActor: vi.fn() }));
const mockedGetActor = vi.mocked(getActor);

const developer: Actor = { login: "dev-user", role: "developer", source: "github" };
const viewer: Actor = { login: "viewer-user", role: "viewer", source: "github" };

const validBody = {
  title: "Export button returns a 500 error",
  body: "Steps: 1. open reports 2. click export. Expected: CSV. Actual: 500 error. Version 1.4.",
};

function params(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function create(body: unknown = validBody): Promise<Response> {
  return createRoute(jsonRequest("http://test/api/tickets", "POST", body));
}

beforeEach(async () => {
  await resetDb();
  mockedGetActor.mockResolvedValue(developer);
});

afterAll(async () => {
  await disconnectDb();
});

describe("POST /api/tickets", () => {
  it("creates, persists, and fixture-triages a ticket", async () => {
    const response = await create();
    expect(response.status).toBe(201);
    const { ticket } = TicketResponseSchema.parse(await response.json());
    expect(ticket.title).toBe(validBody.title);
    expect(ticket.createdBy).toBe("dev-user");
    // Fixture triage classifies this as a bug, which makes it eligible for approval.
    expect(ticket.status).toBe("awaiting_approval");
    expect(ticket.triage?.adapter).toBe("fixture");
    expect(ticket.triage?.result.category).toBe("bug");

    const fetched = await getTicketRoute(new Request("http://test"), params(ticket.id));
    expect(fetched.status).toBe(200);
    expect(TicketResponseSchema.parse(await fetched.json()).ticket.id).toBe(ticket.id);
  });

  it("returns 400 with field details for an invalid body", async () => {
    const response = await create({ title: "x", body: "" });
    expect(response.status).toBe(400);
    const { error } = ErrorResponseSchema.parse(await response.json());
    expect(error.code).toBe("validation_error");
    expect(error.details?.map((detail) => detail.path).sort()).toEqual(["body", "title"]);
  });

  it("returns 400 for malformed JSON", async () => {
    const response = await create("{not json");
    expect(response.status).toBe(400);
    expect(ErrorResponseSchema.parse(await response.json()).error.code).toBe("validation_error");
  });

  it("rejects unknown fields such as a client-supplied status", async () => {
    const response = await create({ ...validBody, status: "resolved" });
    expect(response.status).toBe(400);
  });

  it("returns 401 for anonymous requests and 403 for viewers", async () => {
    mockedGetActor.mockResolvedValue(null);
    const anonymous = await create();
    expect(anonymous.status).toBe(401);
    expect(ErrorResponseSchema.parse(await anonymous.json()).error.code).toBe("unauthorized");

    mockedGetActor.mockResolvedValue(viewer);
    const forbidden = await create();
    expect(forbidden.status).toBe(403);
    expect(ErrorResponseSchema.parse(await forbidden.json()).error.code).toBe("forbidden");
  });
});

describe("GET /api/tickets", () => {
  it("lists tickets newest first and allows viewers", async () => {
    await create({ ...validBody, title: "First ticket" });
    await create({ ...validBody, title: "Second ticket" });
    mockedGetActor.mockResolvedValue(viewer);
    const response = await listRoute();
    expect(response.status).toBe(200);
    const { tickets } = ListTicketsResponseSchema.parse(await response.json());
    expect(tickets.map((ticket) => ticket.title)).toEqual(["Second ticket", "First ticket"]);
  });

  it("returns 401 for anonymous requests", async () => {
    mockedGetActor.mockResolvedValue(null);
    expect((await listRoute()).status).toBe(401);
  });
});

describe("GET /api/tickets/[id]", () => {
  it("returns 404 for unknown and malformed IDs", async () => {
    const unknown = await getTicketRoute(
      new Request("http://test"),
      params("11111111-1111-4111-8111-111111111111"),
    );
    expect(unknown.status).toBe(404);
    const malformed = await getTicketRoute(new Request("http://test"), params("not-a-uuid"));
    expect(malformed.status).toBe(404);
  });

  it("returns 401 for anonymous requests", async () => {
    mockedGetActor.mockResolvedValue(null);
    const response = await getTicketRoute(
      new Request("http://test"),
      params("11111111-1111-4111-8111-111111111111"),
    );
    expect(response.status).toBe(401);
  });
});
