import { z } from "zod";

export const RESOLVED_SEARCH_MAX_LIMIT = 10;
export const RESOLVED_SEARCH_MAX_QUERY = 1_000;

/** Query parameters for GET /api/resolved-tickets. */
export const SearchResolvedTicketsQuerySchema = z.strictObject({
  query: z.string().trim().min(1).max(RESOLVED_SEARCH_MAX_QUERY),
  limit: z.coerce.number().int().min(1).max(RESOLVED_SEARCH_MAX_LIMIT).default(5),
});
export type SearchResolvedTicketsQuery = z.infer<typeof SearchResolvedTicketsQuerySchema>;

export const ResolvedTicketHitSchema = z.strictObject({
  /** Stable source ID, e.g. "resolved/RT-103". */
  sourceId: z.string(),
  title: z.string(),
  excerpt: z.string(),
  score: z.number(),
  /** Repository-relative path of the source document. */
  sourceReference: z.string(),
});

export const SearchResolvedTicketsResponseSchema = z.strictObject({
  retriever: z.enum(["keyword", "semantic"]),
  results: z.array(ResolvedTicketHitSchema),
});
export type SearchResolvedTicketsResponse = z.infer<typeof SearchResolvedTicketsResponseSchema>;
