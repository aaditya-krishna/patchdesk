import { TriageResultSchema, type TriageResult } from "@patchdesk/shared";
import { describe, expect, it, vi } from "vitest";

import {
  evidenceViolations,
  getTriageAdapter,
  runTriage,
  TriageConfigError,
  type TriageAdapter,
  type TriageInput,
} from "@/lib/services/triage";
import { fixtureTriage, fixtureTriageAdapter } from "@/lib/services/triage/fixture";

const input: TriageInput = {
  title: "Export fails",
  body: "Clicking export gives an error.",
  evidence: [],
};
const withEvidence: TriageInput = {
  ...input,
  evidence: [{ sourceId: "doc/csv-import-export", title: "CSV", excerpt: "Exports use RFC 4180" }],
};

const validResult: TriageResult = {
  category: "bug",
  severity: "medium",
  summary: "Export fails",
  acceptanceCriteria: [],
  missingInformation: [],
  evidenceSourceIds: [],
  insufficientEvidence: true,
  confidence: 0.3,
};

const usage = { inputTokens: 100, outputTokens: 20 };

/** MOCK adapter returning the given outputs in order, each with fixed usage. */
function mockAdapter(...outputs: unknown[]): TriageAdapter & { calls: () => number } {
  const triage = vi.fn<TriageAdapter["triage"]>();
  for (const output of outputs) {
    triage.mockResolvedValueOnce({ output, usage, servedModel: "mock-model" });
  }
  return { kind: "claude", model: "mock-model", triage, calls: () => triage.mock.calls.length };
}

describe("runTriage", () => {
  it("returns valid output on the first attempt with its usage", async () => {
    const outcome = await runTriage(mockAdapter(validResult), input);
    expect(outcome).toEqual({
      ok: true,
      result: validResult,
      attempts: 1,
      usage,
      servedModel: "mock-model",
    });
  });

  it("retries once after invalid output and sums usage across attempts", async () => {
    const adapter = mockAdapter({ category: "bug" }, validResult);
    const outcome = await runTriage(adapter, input);
    expect(outcome.ok).toBe(true);
    expect(outcome.attempts).toBe(2);
    expect(outcome.usage).toEqual({ inputTokens: 200, outputTokens: 40 });
    expect(adapter.calls()).toBe(2);
  });

  it("fails after two invalid outputs without returning partial data", async () => {
    const adapter = mockAdapter({ category: "bug" }, { ...validResult, confidence: 7 });
    const outcome = await runTriage(adapter, input);
    expect(outcome.ok).toBe(false);
    expect(outcome).not.toHaveProperty("result");
    if (!outcome.ok) {
      expect(outcome.error.code).toBe("invalid_output");
    }
    expect(adapter.calls()).toBe(2);
  });

  it("treats a cited source that was not provided as invalid output", async () => {
    const invented = { ...validResult, evidenceSourceIds: ["resolved/RT-999"] };
    const outcome = await runTriage(mockAdapter(invented, invented), withEvidence);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error.message).toContain("resolved/RT-999");
    }
  });

  it("accepts citations of provided sources", async () => {
    const cited = {
      ...validResult,
      evidenceSourceIds: ["doc/csv-import-export"],
      insufficientEvidence: false,
    };
    expect((await runTriage(mockAdapter(cited), withEvidence)).ok).toBe(true);
  });

  it("rejects a claim of sufficient evidence when no evidence was provided", async () => {
    const overconfident = { ...validResult, insufficientEvidence: false };
    const outcome = await runTriage(mockAdapter(overconfident, overconfident), input);
    expect(outcome.ok).toBe(false);
    expect(evidenceViolations(overconfident, input)).toEqual([
      "insufficientEvidence must be true when no evidence was provided",
    ]);
  });

  it("reports an adapter exception as adapter_error", async () => {
    const adapter: TriageAdapter = {
      kind: "claude",
      model: "mock-throws",
      triage: () => Promise.reject(new Error("network down")),
    };
    const outcome = await runTriage(adapter, input);
    expect(outcome).toEqual({
      ok: false,
      error: { code: "adapter_error", message: "network down" },
      attempts: 1,
      usage: null,
      servedModel: null,
    });
  });
});

describe("fixture triage adapter", () => {
  it("is labeled as a fixture", () => {
    expect(fixtureTriageAdapter.kind).toBe("fixture");
    expect(fixtureTriageAdapter.model).toBe("fixture-rules-v1");
  });

  it("always produces schema-valid output that claims no evidence", () => {
    for (const body of ["", "x", "Please add dark mode", "How do I reset?", "Crash: data loss!"]) {
      const result = fixtureTriage({ title: "t", body });
      expect(TriageResultSchema.safeParse(result).success).toBe(true);
      expect(result.evidenceSourceIds).toEqual([]);
      expect(result.insufficientEvidence).toBe(true);
      expect(result.summary.startsWith("[fixture]")).toBe(true);
    }
  });

  it("categorizes with simple keyword rules", () => {
    expect(
      fixtureTriage({ title: "Feature request", body: "Please add CSV export" }).category,
    ).toBe("feature_request");
    expect(fixtureTriage({ title: "Crash", body: "The app crashes on save" }).category).toBe("bug");
    expect(fixtureTriage({ title: "Question", body: "How do I invite a teammate?" }).category).toBe(
      "question",
    );
    expect(fixtureTriage({ title: "Hmm", body: "Something seems off today" }).category).toBe(
      "unclear",
    );
  });

  it("lists missing reproduction details for an underspecified bug", () => {
    const result = fixtureTriage({ title: "Broken", body: "The board is broken" });
    expect(result.missingInformation).toEqual([
      "Steps to reproduce",
      "Expected behavior",
      "Actual behavior",
      "Version or environment",
    ]);
  });
});

describe("getTriageAdapter", () => {
  it("returns null when unset: no silent fixture fallback", () => {
    expect(getTriageAdapter({})).toBeNull();
    expect(getTriageAdapter({ PATCHDESK_TRIAGE_ADAPTER: "  " })).toBeNull();
  });

  it("returns the fixture adapter only when explicitly chosen", () => {
    expect(getTriageAdapter({ PATCHDESK_TRIAGE_ADAPTER: "fixture" })).toBe(fixtureTriageAdapter);
  });

  it("builds the Claude adapter only when explicitly chosen", () => {
    const adapter = getTriageAdapter({ PATCHDESK_TRIAGE_ADAPTER: "claude" });
    expect(adapter?.kind).toBe("claude");
    expect(adapter?.model).toBe("claude-opus-5-5");
  });

  it("rejects unknown adapters", () => {
    expect(() => getTriageAdapter({ PATCHDESK_TRIAGE_ADAPTER: "gpt" })).toThrow(TriageConfigError);
  });
});
