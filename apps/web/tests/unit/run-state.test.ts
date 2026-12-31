import { RUN_STATES, type RunState } from "@patchdesk/shared";
import { describe, expect, it } from "vitest";

import { boundEvidence, estimateTokens } from "@/lib/services/context";
import { isLegalRunTransition, successCheckViolations } from "@/lib/services/run-state";

const LEGAL = new Set<string>([
  "queued->running",
  "queued->failed",
  "running->queued",
  "running->needs_information",
  "running->failed",
  "running->review_required",
  "running->draft_pr_created",
  "review_required->draft_pr_created",
]);

const pairs: [RunState, RunState][] = RUN_STATES.flatMap((from) =>
  RUN_STATES.map((to): [RunState, RunState] => [from, to]),
);

describe("run transition matrix", () => {
  it.each(pairs)("%s -> %s", (from, to) => {
    expect(isLegalRunTransition(from, to)).toBe(LEGAL.has(`${from}->${to}`));
  });

  it("never leaves a terminal failure or unresolved state", () => {
    for (const to of RUN_STATES) {
      expect(isLegalRunTransition("failed", to)).toBe(false);
      expect(isLegalRunTransition("needs_information", to)).toBe(false);
    }
  });
});

describe("successCheckViolations", () => {
  const good = [
    { key: "verify:regression-before", outcome: "failed" },
    { key: "verify:regression-after", outcome: "passed" },
    { key: "verify:full-suite", outcome: "passed" },
  ];

  it("accepts fail-before, pass-after, and a passing suite", () => {
    expect(successCheckViolations(good)).toEqual([]);
  });

  it("blocks missing checks, not_run, and a regression test that passed before the fix", () => {
    expect(successCheckViolations([])).toHaveLength(3);
    expect(
      successCheckViolations([
        good[0]!,
        good[1]!,
        { key: "verify:full-suite", outcome: "not_run" },
      ]),
    ).toEqual(["verify:full-suite is not_run, expected passed"]);
    expect(
      successCheckViolations([
        { key: "verify:regression-before", outcome: "passed" },
        good[1]!,
        good[2]!,
      ]),
    ).toEqual(["verify:regression-before is passed, expected failed"]);
  });
});

describe("context recipe", () => {
  const source = (sourceId: string, excerpt: string) => ({
    sourceId,
    kind: "doc" as const,
    title: sourceId,
    chunkId: `${sourceId}#0`,
    excerpt,
    score: 1,
  });

  it("deduplicates sources and enforces the token budget", () => {
    const kept = boundEvidence(
      [
        source("a", "x".repeat(400)),
        source("a", "dup"),
        source("b", "y".repeat(400)),
        source("c", "z".repeat(4000)),
      ],
      300,
    );
    expect(kept.map((item) => item.sourceId)).toEqual(["a", "b"]);
    expect(estimateTokens("abcd")).toBe(1);
  });
});
