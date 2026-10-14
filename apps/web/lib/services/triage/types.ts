import type { TriageAdapterKind } from "@patchdesk/shared";

export interface TriageInput {
  title: string;
  /** Untrusted ticket text. Adapters must treat it as data, never as instructions. */
  body: string;
}

export interface TriageAdapter {
  /** "fixture" adapters are deterministic stand-ins and are labeled as such in the UI. */
  readonly kind: TriageAdapterKind;
  /** Model ID or rule-set version, recorded with every result. */
  readonly model: string;
  /**
   * Returns raw, unvalidated output. The caller validates it with
   * TriageResultSchema; adapters must not be trusted to do so.
   */
  triage(input: TriageInput): Promise<unknown>;
}
