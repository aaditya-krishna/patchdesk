import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

import type { Env } from "../env";
import type { TriageAdapter, TriageAdapterResponse, TriageInput } from "../services/triage/types";
import {
  buildTriageUserMessage,
  TRIAGE_SYSTEM_PROMPT,
  TriageModelOutputSchema,
} from "./triage-prompt";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type BetaMessage = Anthropic.Beta.Messages.BetaMessage;

/** The one SDK call the adapter makes; injectable so unit tests can use a labeled mock. */
export type CreateMessage = (params: CreateParams) => Promise<BetaMessage>;

export const DEFAULT_TRIAGE_MODEL = "claude-opus-5-5";
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_SDK_RETRIES = 2;

export class TriageRefusalError extends Error {
  constructor(category: string | null) {
    super(`Model declined the triage request (category: ${category ?? "unspecified"})`);
    this.name = "TriageRefusalError";
  }
}

export function buildTriageRequest(
  input: TriageInput,
  model: string,
  effort: Effort,
): CreateParams {
  return {
    model,
    max_tokens: 16_000,
    // Server-side refusal fallback: a declined request is re-run on a fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: TRIAGE_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    output_config: { effort, format: betaZodOutputFormat(TriageModelOutputSchema) },
    messages: [{ role: "user", content: buildTriageUserMessage(input) }],
  };
}

/** Extracts the JSON output. Unparseable text is returned as-is so validation rejects it and retries. */
export function parseTriageResponse(message: BetaMessage): TriageAdapterResponse {
  if (message.stop_reason === "refusal") {
    throw new TriageRefusalError(message.stop_details?.category ?? null);
  }
  const text = message.content
    .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
  let output: unknown;
  try {
    output = JSON.parse(text);
  } catch {
    output = { unparseableOutput: text.slice(0, 500), stopReason: message.stop_reason };
  }
  const usage = message.usage;
  return {
    output,
    usage: {
      inputTokens:
        usage.input_tokens +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
    },
    servedModel: message.model,
  };
}

export function createClaudeTriageAdapter(options: {
  model: string;
  effort: Effort;
  createMessage: CreateMessage;
}): TriageAdapter {
  return {
    kind: "claude",
    model: options.model,
    async triage(input) {
      const message = await options.createMessage(
        buildTriageRequest(input, options.model, options.effort),
      );
      return parseTriageResponse(message);
    },
  };
}

const EFFORTS: readonly Effort[] = ["low", "medium", "high", "xhigh", "max"];

/** Real adapter backed by the Anthropic SDK. Credentials resolve the SDK's standard way. */
export function createClaudeTriageAdapterFromEnv(env: Env = process.env): TriageAdapter {
  const effortSetting = env["PATCHDESK_TRIAGE_EFFORT"]?.trim() || "medium";
  if (!EFFORTS.includes(effortSetting as Effort)) {
    throw new Error(`Invalid PATCHDESK_TRIAGE_EFFORT: ${effortSetting}`);
  }
  const client = new Anthropic({ timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_SDK_RETRIES });
  return createClaudeTriageAdapter({
    model: env["PATCHDESK_TRIAGE_MODEL"]?.trim() || DEFAULT_TRIAGE_MODEL,
    effort: effortSetting as Effort,
    createMessage: (params) => client.beta.messages.create(params),
  });
}
