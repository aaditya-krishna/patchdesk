import type { RunState } from "@patchdesk/shared";

/**
 * Legal run state transitions. `transitionRun()` enforces this table for
 * every state change.
 * - running -> queued happens only when a lease expires (crash recovery).
 * - queued -> failed happens when a run exceeds its attempt limit.
 * - review_required -> draft_pr_created is reserved for a developer-triggered publish.
 */
export const RUN_TRANSITIONS: Readonly<Record<RunState, readonly RunState[]>> = {
  queued: ["running", "failed"],
  running: ["queued", "needs_information", "failed", "review_required", "draft_pr_created"],
  needs_information: [],
  failed: [],
  review_required: ["draft_pr_created"],
  draft_pr_created: [],
};

export function isLegalRunTransition(from: RunState, to: RunState): boolean {
  return RUN_TRANSITIONS[from].includes(to);
}

/** The verification steps that must exist, with these outcomes, before a run may claim success. */
export const REQUIRED_SUCCESS_CHECKS: Readonly<Record<string, "passed" | "failed">> = {
  "verify:regression-before": "failed",
  "verify:regression-after": "passed",
  "verify:full-suite": "passed",
};

export const SUCCESS_STATES: readonly RunState[] = ["review_required", "draft_pr_created"];

/**
 * Returns the reasons recorded checks do not support a success state (empty
 * when they do). A missing check or a not_run outcome blocks success.
 */
export function successCheckViolations(
  steps: readonly { key: string; outcome: string | null }[],
): string[] {
  const byKey = new Map(steps.map((step) => [step.key, step.outcome]));
  return Object.entries(REQUIRED_SUCCESS_CHECKS).flatMap(([key, expected]) => {
    const actual = byKey.get(key);
    if (actual === undefined) {
      return [`${key} was not recorded`];
    }
    return actual === expected
      ? []
      : [`${key} is ${actual ?? "missing an outcome"}, expected ${expected}`];
  });
}
