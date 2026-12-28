import {
  ErrorResponseSchema,
  RunResponseSchema,
  SearchResolvedTicketsResponseSchema,
  TicketResponseSchema,
  type RunDetail,
  type SearchResolvedTicketsResponse,
  type Ticket,
} from "@patchdesk/shared";
import type { z } from "zod";

/** What the MCP tools need from PatchDesk. The real client calls the REST API; tests use a labeled mock. */
export interface PatchDeskApi {
  getTicket(ticketId: string): Promise<Ticket>;
  searchResolvedTickets(query: string, limit: number): Promise<SearchResolvedTicketsResponse>;
  getRun(runId: string): Promise<RunDetail>;
}

export class PatchDeskApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "PatchDeskApiError";
  }
}

const REQUEST_TIMEOUT_MS = 15_000;

/**
 * Calls the PatchDesk REST API with the MCP service token, so tools go
 * through the same authentication, role checks, and services as the
 * dashboard. Every response is validated with the shared Zod schemas.
 */
export class HttpPatchDeskApi implements PatchDeskApi {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
  ) {}

  private async get<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>> {
    const response = await fetch(new URL(path, this.baseUrl), {
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const parsed = ErrorResponseSchema.safeParse(body);
      throw new PatchDeskApiError(
        response.status,
        parsed.success ? parsed.data.error.code : "http_error",
        parsed.success
          ? parsed.data.error.message
          : `PatchDesk API returned HTTP ${response.status}`,
      );
    }
    return schema.parse(body);
  }

  async getTicket(ticketId: string): Promise<Ticket> {
    const { ticket } = await this.get(
      `/api/tickets/${encodeURIComponent(ticketId)}`,
      TicketResponseSchema,
    );
    return ticket;
  }

  searchResolvedTickets(query: string, limit: number): Promise<SearchResolvedTicketsResponse> {
    const params = new URLSearchParams({ query, limit: String(limit) });
    return this.get(
      `/api/resolved-tickets?${params.toString()}`,
      SearchResolvedTicketsResponseSchema,
    );
  }

  async getRun(runId: string): Promise<RunDetail> {
    const { run } = await this.get(`/api/runs/${encodeURIComponent(runId)}`, RunResponseSchema);
    return run;
  }
}
