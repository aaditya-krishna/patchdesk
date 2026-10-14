import type { TriageResult } from "@patchdesk/shared";

import type { TriageAdapter, TriageInput } from "./types";

/**
 * FIXTURE triage adapter. Deterministic keyword rules, no model call.
 *
 * It exists so tickets can flow end to end before real triage (M3) and so tests
 * have a stable triage source. Its output is a placeholder, not an analysis:
 * it never cites evidence and always reports insufficient evidence. The UI
 * shows a "fixture" badge wherever its output appears.
 */
export const FIXTURE_TRIAGE_MODEL = "fixture-rules-v1";

const FEATURE_PATTERNS = [
  /\bfeature request\b/i,
  /\bwould be (nice|great)\b/i,
  /\bplease add\b/i,
  /\bcan you add\b/i,
];
const QUESTION_PATTERNS = [
  /^\s*(how|what|why|where|when|can|is|does)\b[^.!]*\?/im,
  /\bhow do i\b/i,
];
const BUG_PATTERNS = [
  /\berror\b/i,
  /\bcrash(es|ed)?\b/i,
  /\bbug\b/i,
  /\bbroken\b/i,
  /\bfails?\b/i,
  /\b500\b/,
  /\bexception\b/i,
  /\bwrong\b/i,
];
const CRITICAL_PATTERNS = [/\bdata loss\b/i, /\bsecurity\b/i, /\ball users\b/i, /\boutage\b/i];
const HIGH_PATTERNS = [/\bcrash(es|ed)?\b/i, /\b500\b/, /\bcannot\b/i, /\bblocked\b/i];

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}

export function fixtureTriage(input: Pick<TriageInput, "title" | "body">): TriageResult {
  const text = `${input.title}\n${input.body}`;

  const category: TriageResult["category"] = matchesAny(text, FEATURE_PATTERNS)
    ? "feature_request"
    : matchesAny(text, BUG_PATTERNS)
      ? "bug"
      : matchesAny(text, QUESTION_PATTERNS)
        ? "question"
        : "unclear";

  const severity: TriageResult["severity"] =
    category !== "bug"
      ? "low"
      : matchesAny(text, CRITICAL_PATTERNS)
        ? "critical"
        : matchesAny(text, HIGH_PATTERNS)
          ? "high"
          : "medium";

  const missingInformation: string[] = [];
  if (category === "bug" || category === "unclear") {
    if (!/\bsteps?\b|^\s*\d+[.)]\s/im.test(input.body)) {
      missingInformation.push("Steps to reproduce");
    }
    if (!/\bexpected\b/i.test(input.body)) {
      missingInformation.push("Expected behavior");
    }
    if (!/\bactual(ly)?\b|\binstead\b/i.test(input.body)) {
      missingInformation.push("Actual behavior");
    }
    if (!/\bversion\b|\bbrowser\b|\bv\d+(\.\d+)*\b/i.test(input.body)) {
      missingInformation.push("Version or environment");
    }
  }

  return {
    category,
    severity,
    summary: `[fixture] ${input.title.trim().slice(0, 180)}`,
    acceptanceCriteria: [],
    missingInformation,
    evidenceSourceIds: [],
    insufficientEvidence: true,
    confidence: 0.1,
  };
}

export const fixtureTriageAdapter: TriageAdapter = {
  kind: "fixture",
  model: FIXTURE_TRIAGE_MODEL,
  triage: (input) =>
    Promise.resolve({
      output: fixtureTriage(input),
      usage: null,
      servedModel: FIXTURE_TRIAGE_MODEL,
    }),
};
