import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Env } from "../env";
import { FixtureEmbeddingProvider } from "./fixture";
import { defaultModelCacheDir, LocalEmbeddingProvider } from "./local";
import { DB_EMBEDDING_DIMENSIONS, type EmbeddingProvider } from "./types";

export { DB_EMBEDDING_DIMENSIONS, type EmbeddingProvider } from "./types";
export { FixtureEmbeddingProvider } from "./fixture";

export class EmbeddingConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmbeddingConfigError";
  }
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

let cached: { key: string; provider: EmbeddingProvider } | null = null;

/**
 * Builds the configured provider. Returns null when EMBEDDING_PROVIDER is unset
 * (semantic retrieval disabled, never silently replaced). Throws when the
 * configured dimensions do not match the database column.
 */
export function getEmbeddingProvider(env: Env = process.env): EmbeddingProvider | null {
  const kind = env["EMBEDDING_PROVIDER"]?.trim();
  if (!kind) {
    return null;
  }
  const dimensions = Number(env["EMBEDDING_DIMENSIONS"] ?? DB_EMBEDDING_DIMENSIONS);
  if (dimensions !== DB_EMBEDDING_DIMENSIONS) {
    throw new EmbeddingConfigError(
      `EMBEDDING_DIMENSIONS=${dimensions} does not match the vector(${DB_EMBEDDING_DIMENSIONS}) column; changing it needs a migration and re-embedding`,
    );
  }
  const model = env["EMBEDDING_MODEL"]?.trim() || "Xenova/all-MiniLM-L6-v2";
  const key = `${kind}:${model}:${dimensions}`;
  if (cached?.key === key) {
    return cached.provider;
  }
  let provider: EmbeddingProvider;
  if (kind === "local") {
    provider = new LocalEmbeddingProvider(model, dimensions, defaultModelCacheDir(REPO_ROOT));
  } else if (kind === "fixture") {
    provider = new FixtureEmbeddingProvider(dimensions);
  } else {
    throw new EmbeddingConfigError(`Unknown EMBEDDING_PROVIDER value: ${kind}`);
  }
  cached = { key, provider };
  return provider;
}
