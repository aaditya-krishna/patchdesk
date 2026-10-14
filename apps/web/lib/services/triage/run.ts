import { TriageResultSchema, type TriageResult } from "@patchdesk/shared";

import type { TokenUsage, TriageAdapter, TriageInput } from "./types";

interface OutcomeMeta {
  attempts: number;
  /** Summed over all attempts, or null when no attempt reported usage. */
  usage: TokenUsage | null;
  servedModel: string | null;
}

export type TriageOutcome =
  | ({ ok: true; result: TriageResult } & OutcomeMeta)
  | ({
      ok: false;
      error: { code: "invalid_output" | "adapter_error"; message: string };
    } & OutcomeMeta);

/** Total attempts for invalid output: the first call plus one retry. */
const MAX_ATTEMPTS = 2;

/**
 * Checks rules the JSON schema cannot express: cited evidence must be among
 * the sources actually provided, and a result with no evidence available must
 * say the evidence is insufficient.
 */
export function evidenceViolations(result: TriageResult, input: TriageInput): string[] {
  const provided = new Set(input.evidence.map((item) => item.sourceId));
  const issues: string[] = [];
  const unknown = result.evidenceSourceIds.filter((id) => !provided.has(id));
  if (unknown.length > 0) {
    issues.push(`evidenceSourceIds cites sources that were not provided: ${unknown.join(", ")}`);
  }
  if (input.evidence.length === 0 && !result.insufficientEvidence) {
    issues.push("insufficientEvidence must be true when no evidence was provided");
  }
  return issues;
}

function addUsage(total: TokenUsage | null, next: TokenUsage | null): TokenUsage | null {
  if (!next) {
    return total;
  }
  return {
    inputTokens: (total?.inputTokens ?? 0) + next.inputTokens,
    outputTokens: (total?.outputTokens ?? 0) + next.outputTokens,
  };
}

/**
 * Runs a triage adapter and validates its output. Invalid output is retried
 * once and then reported as a failure; a partial result is never returned.
 * Adapter exceptions are not retried here (the SDK already retries transient errors).
 */
export async function runTriage(
  adapter: TriageAdapter,
  input: TriageInput,
): Promise<TriageOutcome> {
  let usage: TokenUsage | null = null;
  let servedModel: string | null = null;
  let lastIssue = "";
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let response;
    try {
      response = await adapter.triage(input);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown adapter error";
      return {
        ok: false,
        error: { code: "adapter_error", message },
        attempts: attempt,
        usage,
        servedModel,
      };
    }
    usage = addUsage(usage, response.usage);
    servedModel = response.servedModel;
    const parsed = TriageResultSchema.safeParse(response.output);
    if (parsed.success) {
      const violations = evidenceViolations(parsed.data, input);
      if (violations.length === 0) {
        return { ok: true, result: parsed.data, attempts: attempt, usage, servedModel };
      }
      lastIssue = violations.join("; ");
      continue;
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
    usage,
    servedModel,
  };
}
