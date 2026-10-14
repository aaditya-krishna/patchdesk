import { z } from "zod";

export const TICKET_STATUSES = [
  "new",
  "triaged",
  "awaiting_approval",
  "in_investigation",
  "resolved",
  "closed",
] as const;

export const TicketStatusSchema = z.enum(TICKET_STATUSES);
export type TicketStatus = z.infer<typeof TicketStatusSchema>;

export const TITLE_MAX = 200;
export const BODY_MAX = 20_000;
export const REPORTER_MAX = 200;

/** Request body for POST /api/tickets. */
export const CreateTicketRequestSchema = z.strictObject({
  title: z.string().trim().min(3, "Title must be at least 3 characters").max(TITLE_MAX),
  body: z.string().trim().min(10, "Report must be at least 10 characters").max(BODY_MAX),
  reporter: z
    .string()
    .trim()
    .max(REPORTER_MAX)
    .transform((value) => (value === "" ? undefined : value))
    .optional(),
});
export type CreateTicketRequest = z.infer<typeof CreateTicketRequestSchema>;

export const TICKET_CATEGORIES = [
  "bug",
  "feature_request",
  "question",
  "duplicate",
  "unclear",
] as const;
export const TicketCategorySchema = z.enum(TICKET_CATEGORIES);

export const SEVERITIES = ["low", "medium", "high", "critical"] as const;
export const SeveritySchema = z.enum(SEVERITIES);

/**
 * Structured triage output. Produced by a triage adapter (fixture or Claude),
 * validated before storage, and never stored partially.
 */
export const TriageResultSchema = z.strictObject({
  category: TicketCategorySchema,
  severity: SeveritySchema,
  summary: z.string().min(1).max(2_000),
  acceptanceCriteria: z.array(z.string().min(1).max(500)).max(20),
  missingInformation: z.array(z.string().min(1).max(500)).max(20),
  /** Stable IDs of retrieved sources the result relies on. Empty when there is no evidence. */
  evidenceSourceIds: z.array(z.string().min(1).max(200)).max(20),
  /** True when the available evidence does not support a confident recommendation. */
  insufficientEvidence: z.boolean(),
  confidence: z.number().min(0).max(1),
});
export type TriageResult = z.infer<typeof TriageResultSchema>;

export const TRIAGE_ADAPTER_KINDS = ["fixture", "claude"] as const;
export const TriageAdapterKindSchema = z.enum(TRIAGE_ADAPTER_KINDS);
export type TriageAdapterKind = z.infer<typeof TriageAdapterKindSchema>;

export const TriageErrorSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
});

/** A ticket as returned by the API. */
export const TicketSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  reporter: z.string().nullable(),
  status: TicketStatusSchema,
  createdBy: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  triage: z
    .strictObject({
      result: TriageResultSchema,
      adapter: TriageAdapterKindSchema,
      model: z.string(),
      triagedAt: z.iso.datetime(),
    })
    .nullable(),
  triageError: TriageErrorSchema.nullable(),
});
export type Ticket = z.infer<typeof TicketSchema>;

export const TicketSummarySchema = TicketSchema.pick({
  id: true,
  title: true,
  status: true,
  createdBy: true,
  createdAt: true,
}).extend({
  category: TicketCategorySchema.nullable(),
  triageAdapter: TriageAdapterKindSchema.nullable(),
});
export type TicketSummary = z.infer<typeof TicketSummarySchema>;

export const ListTicketsResponseSchema = z.strictObject({
  tickets: z.array(TicketSummarySchema),
});
export type ListTicketsResponse = z.infer<typeof ListTicketsResponseSchema>;

export const TicketResponseSchema = z.strictObject({ ticket: TicketSchema });
export type TicketResponse = z.infer<typeof TicketResponseSchema>;
