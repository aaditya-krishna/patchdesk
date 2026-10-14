/** Pure metric functions for eval runs. No I/O, so they are unit-tested directly. */

export function recallAtK(
  relevant: readonly string[],
  retrieved: readonly string[],
  k: number,
): number {
  if (relevant.length === 0) {
    throw new Error("recall is undefined without labeled relevant sources");
  }
  const top = new Set(retrieved.slice(0, k));
  return relevant.filter((id) => top.has(id)).length / relevant.length;
}

export function hitAtK(
  relevant: readonly string[],
  retrieved: readonly string[],
  k: number,
): boolean {
  const top = new Set(retrieved.slice(0, k));
  return relevant.some((id) => top.has(id));
}

/** Reciprocal rank of the first relevant source, 0 if none is retrieved. */
export function reciprocalRank(relevant: readonly string[], retrieved: readonly string[]): number {
  const relevantSet = new Set(relevant);
  const index = retrieved.findIndex((id) => relevantSet.has(id));
  return index === -1 ? 0 : 1 / (index + 1);
}

export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Nearest-rank percentile (p in 0..100). */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}

export type Confusion = Record<string, Record<string, number>>;

/** confusion[expected][predicted] = count. Missing predictions count as "(failed)". */
export function confusionMatrix(
  pairs: readonly { expected: string; predicted: string | null }[],
): Confusion {
  const matrix: Confusion = {};
  for (const { expected, predicted } of pairs) {
    const row = (matrix[expected] ??= {});
    const key = predicted ?? "(failed)";
    row[key] = (row[key] ?? 0) + 1;
  }
  return matrix;
}

/** USD per million tokens. Source: Anthropic pricing as cached in the claude-api skill, 2026-10-06. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
};

/**
 * Upper-bound cost estimate: every input token is priced at the uncached rate,
 * because cache reads are not separated in the recorded usage. Null for unknown models.
 */
export function estimateCostUsd(
  model: string,
  usage: { inputTokens: number; outputTokens: number },
): number | null {
  const price = PRICES[model];
  if (!price) {
    return null;
  }
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Leakage check: returns the ids of eval cases whose text appears in the
 * corpus (any 60-character window of the body, or the whole body if shorter
 * but at least 25 characters), or whose id appears in the corpus at all.
 */
export function findLeaks(
  cases: readonly { id: string; body: string }[],
  corpusTexts: readonly string[],
): string[] {
  const corpus = normalize(corpusTexts.join("\n"));
  const window = 60;
  const leaks: string[] = [];
  for (const evalCase of cases) {
    const body = normalize(evalCase.body);
    let leaked = corpus.includes(evalCase.id.toLowerCase());
    if (!leaked && body.length < window) {
      leaked = body.length >= 25 && corpus.includes(body);
    }
    for (let start = 0; !leaked && start + window <= body.length; start += 20) {
      leaked = corpus.includes(body.slice(start, start + window));
    }
    if (leaked) {
      leaks.push(evalCase.id);
    }
  }
  return leaks;
}
