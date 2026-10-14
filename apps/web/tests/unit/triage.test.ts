import { TriageResultSchema, type TriageResult } from "@patchdesk/shared";
import { describe, expect, it, vi } from "vitest";

import {
  getTriageAdapter,
  runTriage,
  TriageConfigError,
  type TriageAdapter,
} from "@/lib/services/triage";
import { fixtureTriage, fixtureTriageAdapter } from "@/lib/services/triage/fixture";

const input = { title: "Export fails", body: "Clicking export gives an error." };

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

/** MOCK adapter returning the given outputs in order. */
function mockAdapter(...outputs: unknown[]): TriageAdapter & { calls: () => number } {
  const triage = vi.fn<TriageAdapter["triage"]>();
  for (const output of outputs) {
    triage.mockResolvedValueOnce(output);
  }
  return { kind: "claude", model: "mock-model", triage, calls: () => triage.mock.calls.length };
}

describe("runTriage", () => {
  it("returns valid output on the first attempt", async () => {
    const adapter = mockAdapter(validResult);
    const outcome = await runTriage(adapter, input);
    expect(outcome).toEqual({ ok: true, result: validResult, attempts: 1 });
  });

  it("retries once after invalid output", async () => {
    const adapter = mockAdapter({ category: "bug" }, validResult);
    const outcome = await runTriage(adapter, input);
    expect(outcome.ok).toBe(true);
    expect(outcome.attempts).toBe(2);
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

  it("rejects unknown and not-yet-implemented adapters", () => {
    expect(() => getTriageAdapter({ PATCHDESK_TRIAGE_ADAPTER: "claude" })).toThrow(
      TriageConfigError,
    );
    expect(() => getTriageAdapter({ PATCHDESK_TRIAGE_ADAPTER: "gpt" })).toThrow(TriageConfigError);
  });
});
