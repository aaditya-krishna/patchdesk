import { createHash } from "node:crypto";

import type { EmbeddingProvider } from "./types";

/**
 * FIXTURE embedding provider for tests: hashes word tokens into a fixed-size
 * bag-of-words vector, then normalizes it. Deterministic and offline. Texts
 * that share words get similar vectors, which is enough to test SQL ordering,
 * but it is NOT a semantic model and must never back real retrieval or evals.
 */
export class FixtureEmbeddingProvider implements EmbeddingProvider {
  readonly kind = "fixture" as const;
  readonly model = "fixture-hash-bow-v1";

  constructor(readonly dimensions: number) {}

  embed(texts: readonly string[]): Promise<number[][]> {
    return Promise.resolve(texts.map((text) => this.embedOne(text)));
  }

  private embedOne(text: string): number[] {
    const vector = new Array<number>(this.dimensions).fill(0);
    for (const token of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
      const bucket = createHash("sha256").update(token).digest().readUInt32BE(0) % this.dimensions;
      vector[bucket] = (vector[bucket] ?? 0) + 1;
    }
    const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0));
    if (norm === 0) {
      // An empty text gets a fixed unit vector so cosine distance stays defined.
      vector[0] = 1;
      return vector;
    }
    return vector.map((value) => value / norm);
  }
}
