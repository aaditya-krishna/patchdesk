import { describe, expect, it } from "vitest";

import { CreateTicketRequestSchema, TriageResultSchema } from "./tickets";

describe("CreateTicketRequestSchema", () => {
  it("accepts a valid ticket and trims whitespace", () => {
    const parsed = CreateTicketRequestSchema.parse({
      title: "  Export fails  ",
      body: "Clicking export shows a 500 error.",
    });
    expect(parsed.title).toBe("Export fails");
    expect(parsed.reporter).toBeUndefined();
  });

  it("treats an empty reporter as absent", () => {
    const parsed = CreateTicketRequestSchema.parse({
      title: "Export fails",
      body: "Clicking export shows a 500 error.",
      reporter: "   ",
    });
    expect(parsed.reporter).toBeUndefined();
  });

  it("rejects missing, too-short, and oversize fields", () => {
    expect(CreateTicketRequestSchema.safeParse({ body: "long enough body" }).success).toBe(false);
    expect(
      CreateTicketRequestSchema.safeParse({ title: "ab", body: "long enough body" }).success,
    ).toBe(false);
    expect(
      CreateTicketRequestSchema.safeParse({ title: "Valid", body: "x".repeat(20_001) }).success,
    ).toBe(false);
  });

  it("rejects unknown fields such as a client-supplied status", () => {
    const result = CreateTicketRequestSchema.safeParse({
      title: "Valid title",
      body: "long enough body",
      status: "resolved",
    });
    expect(result.success).toBe(false);
  });
});

describe("TriageResultSchema", () => {
  const valid = {
    category: "bug",
    severity: "medium",
    summary: "Export returns 500",
    acceptanceCriteria: ["Export downloads a CSV"],
    missingInformation: [],
    evidenceSourceIds: [],
    insufficientEvidence: true,
    confidence: 0.4,
  };

  it("accepts a complete result", () => {
    expect(TriageResultSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects a partial result", () => {
    const { severity: _severity, ...partial } = valid;
    expect(TriageResultSchema.safeParse(partial).success).toBe(false);
  });

  it("rejects out-of-range confidence and unknown categories", () => {
    expect(TriageResultSchema.safeParse({ ...valid, confidence: 1.5 }).success).toBe(false);
    expect(TriageResultSchema.safeParse({ ...valid, category: "outage" }).success).toBe(false);
  });
});
