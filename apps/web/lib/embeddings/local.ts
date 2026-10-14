import path from "node:path";

import type { EmbeddingProvider } from "./types";

type Extractor = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist(): unknown }>;

/**
 * In-process embeddings with transformers.js (ONNX runtime). No API key, and
 * text never leaves the machine. The model is downloaded from the Hugging
 * Face hub on first use and cached under `.cache/models` at the repo root.
 */
export class LocalEmbeddingProvider implements EmbeddingProvider {
  readonly kind = "local" as const;
  private extractor: Promise<Extractor> | null = null;

  constructor(
    readonly model: string,
    readonly dimensions: number,
    private readonly cacheDir: string,
  ) {}

  private load(): Promise<Extractor> {
    this.extractor ??= (async () => {
      const transformers = await import("@huggingface/transformers");
      transformers.env.cacheDir = this.cacheDir;
      const pipe = await transformers.pipeline("feature-extraction", this.model, {
        dtype: "fp32",
      });
      return pipe as unknown as Extractor;
    })();
    return this.extractor;
  }

  async embed(texts: readonly string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }
    const extractor = await this.load();
    const output = await extractor([...texts], { pooling: "mean", normalize: true });
    const vectors = output.tolist();
    if (!isMatrix(vectors, texts.length, this.dimensions)) {
      throw new Error(
        `Embedding model ${this.model} returned an unexpected shape (expected ${texts.length} x ${this.dimensions})`,
      );
    }
    return vectors;
  }
}

function isMatrix(value: unknown, rows: number, columns: number): value is number[][] {
  return (
    Array.isArray(value) &&
    value.length === rows &&
    value.every(
      (row) =>
        Array.isArray(row) &&
        row.length === columns &&
        row.every((cell) => typeof cell === "number" && Number.isFinite(cell)),
    )
  );
}

export function defaultModelCacheDir(repoRoot: string): string {
  return path.join(repoRoot, ".cache", "models");
}
