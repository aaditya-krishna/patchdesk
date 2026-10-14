import "server-only";

import type { SearchResolvedTicketsResponse } from "@patchdesk/shared";

import { UnavailableError } from "./errors";
import { getSources } from "./knowledge";
import { getConfiguredRetriever, type Retriever } from "./retrieval";

/**
 * Searches resolved tickets with the configured retriever. Used by the REST
 * endpoint that backs the MCP `search_resolved_tickets` tool.
 */
export async function searchResolvedTickets(
  query: string,
  limit: number,
  retriever: Retriever | null = getConfiguredRetriever(),
): Promise<SearchResolvedTicketsResponse> {
  if (!retriever) {
    throw new UnavailableError("Retrieval is not configured (set PATCHDESK_RETRIEVER)");
  }
  const hits = await retriever.search(query, limit, "resolved_ticket");
  const { found } = await getSources(hits.map((hit) => hit.sourceId));
  const paths = new Map(found.map((source) => [source.id, source.sourcePath]));
  return {
    retriever: retriever.name,
    results: hits.map((hit) => ({
      sourceId: hit.sourceId,
      title: hit.title,
      excerpt: hit.excerpt,
      score: hit.score,
      sourceReference: paths.get(hit.sourceId) ?? hit.sourceId,
    })),
  };
}
