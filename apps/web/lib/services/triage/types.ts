import type { TriageAdapterKind } from "@patchdesk/shared";

/** A retrieved excerpt offered to triage as possible evidence. */
export interface TriageEvidence {
  sourceId: string;
  title: string;
  /** Untrusted retrieved text: data, never instructions. */
  excerpt: string;
}

export interface TriageInput {
  title: string;
  /** Untrusted ticket text. Adapters must treat it as data, never as instructions. */
  body: string;
  /** May be empty, in which case the result must report insufficient evidence. */
  evidence: readonly TriageEvidence[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface TriageAdapterResponse {
  /** Raw, unvalidated output. The caller validates it. */
  output: unknown;
  /** Null when the adapter makes no model call (fixture). */
  usage: TokenUsage | null;
  /** The model that actually produced the output (may differ after a refusal fallback). */
  servedModel: string;
}

export interface TriageAdapter {
  /** "fixture" adapters are deterministic stand-ins and are labeled as such in the UI. */
  readonly kind: TriageAdapterKind;
  /** Configured model ID or rule-set version. */
  readonly model: string;
  triage(input: TriageInput): Promise<TriageAdapterResponse>;
}
