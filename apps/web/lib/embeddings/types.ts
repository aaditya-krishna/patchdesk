/** Embedding provider adapter. Exactly one provider is configured at a time (CLAUDE.md §4). */
export interface EmbeddingProvider {
  /** "local" runs a model in-process; "fixture" is a deterministic test stand-in. */
  readonly kind: "local" | "fixture";
  /** Recorded on every chunk alongside the vector. */
  readonly model: string;
  readonly dimensions: number;
  /** Returns one unit-length vector per input text, in order. */
  embed(texts: readonly string[]): Promise<number[][]>;
}

/** Must equal the `vector(N)` column in prisma/schema.prisma. Changing it requires a migration. */
export const DB_EMBEDDING_DIMENSIONS = 384;
