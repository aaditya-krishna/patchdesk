import type { Env } from "../../env";

import { fixtureTriageAdapter } from "./fixture";
import type { TriageAdapter } from "./types";

export type { TriageAdapter, TriageInput } from "./types";
export { runTriage, type TriageOutcome } from "./run";

export class TriageConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TriageConfigError";
  }
}

/**
 * Selects the triage adapter from PATCHDESK_TRIAGE_ADAPTER. The choice is
 * always explicit: an unset value means "do not triage", never a silent
 * fallback to the fixture.
 */
export function getTriageAdapter(env: Env = process.env): TriageAdapter | null {
  const choice = env["PATCHDESK_TRIAGE_ADAPTER"]?.trim();
  if (!choice) {
    return null;
  }
  if (choice === "fixture") {
    return fixtureTriageAdapter;
  }
  if (choice === "claude") {
    throw new TriageConfigError(
      "The claude triage adapter is planned for M3 and not implemented yet",
    );
  }
  throw new TriageConfigError(`Unknown PATCHDESK_TRIAGE_ADAPTER value: ${choice}`);
}
