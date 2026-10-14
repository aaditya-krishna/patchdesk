import { TriageResultSchema, type TriageResult } from "@patchdesk/shared";

import type { TriageAdapter, TriageInput } from "./types";

export type TriageOutcome =
  | { ok: true; result: TriageResult; attempts: number }
  | {
      ok: false;
      error: { code: "invalid_output" | "adapter_error"; message: string };
      attempts: number;
    };

/** Total attempts for invalid output: the first call plus one retry. */
const MAX_ATTEMPTS = 2;

/**
 * Runs a triage adapter and validates its output. Invalid output is retried
 * once and then reported as a failure; a partial result is never returned.
 * Adapter exceptions are not retried here (network retries belong in the adapter).
 */
export async function runTriage(
  adapter: TriageAdapter,
  input: TriageInput,
): Promise<TriageOutcome> {
  let lastIssue = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let raw: unknown;
    try {
      raw = await adapter.triage(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown adapter error";
      return { ok: false, error: { code: "adapter_error", message }, attempts: attempt };
    }
    const parsed = TriageResultSchema.safeParse(raw);
    if (parsed.success) {
      return { ok: true, result: parsed.data, attempts: attempt };
    }
    lastIssue = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
  }
  return {
    ok: false,
    error: {
      code: "invalid_output",
      message: `Triage output failed validation twice: ${lastIssue}`,
    },
    attempts: MAX_ATTEMPTS,
  };
}
