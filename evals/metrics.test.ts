import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  confusionMatrix,
  estimateCostUsd,
  findLeaks,
  hitAtK,
  mean,
  percentile,
  recallAtK,
  reciprocalRank,
} from "./metrics";
import { EvalCaseSchema } from "./schema";

const here = path.dirname(fileURLToPath(import.meta.url));

describe("retrieval metrics", () => {
  it("computes recall@k over labeled sources", () => {
    expect(recallAtK(["a", "b"], ["x", "a", "y", "z", "q", "b"], 5)).toBe(0.5);
    expect(recallAtK(["a"], ["a"], 5)).toBe(1);
    expect(() => recallAtK([], ["a"], 5)).toThrow();
  });

  it("computes hit@k and reciprocal rank", () => {
    expect(hitAtK(["b"], ["a", "b"], 1)).toBe(false);
    expect(hitAtK(["b"], ["a", "b"], 2)).toBe(true);
    expect(reciprocalRank(["b"], ["a", "b"])).toBe(0.5);
    expect(reciprocalRank(["z"], ["a", "b"])).toBe(0);
  });
});

describe("aggregates", () => {
  it("computes mean and nearest-rank percentiles", () => {
    expect(mean([])).toBeNull();
    expect(mean([1, 2, 3])).toBe(2);
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 95)).toBe(5);
  });

  it("builds a confusion matrix with failures counted", () => {
    expect(
      confusionMatrix([
        { expected: "bug", predicted: "bug" },
        { expected: "bug", predicted: "unclear" },
        { expected: "bug", predicted: null },
      ]),
    ).toEqual({ bug: { bug: 1, unclear: 1, "(failed)": 1 } });
  });

  it("estimates cost only for known models", () => {
    expect(
      estimateCostUsd("claude-opus-5-5", { inputTokens: 1_000_000, outputTokens: 100_000 }),
    ).toBe(6);
    expect(estimateCostUsd("fixture-rules-v1", { inputTokens: 1, outputTokens: 1 })).toBeNull();
  });
});

describe("findLeaks", () => {
  const body =
    "Our script pages through the tasks endpoint and the final task never appears in results.";

  it("detects a copied eval body and an eval id in the corpus", () => {
    expect(findLeaks([{ id: "EV-900", body }], [`Prefix. ${body.toUpperCase()} Suffix.`])).toEqual([
      "EV-900",
    ]);
    expect(findLeaks([{ id: "EV-901", body }], ["see EV-901 for details"])).toEqual(["EV-901"]);
  });

  it("does not flag unrelated text", () => {
    expect(findLeaks([{ id: "EV-902", body }], ["Pagination uses page and pageSize."])).toEqual([]);
  });
});

describe("dataset files", () => {
  const load = (split: string) =>
    fs
      .readFileSync(path.join(here, "datasets", `${split}.jsonl`), "utf8")
      .trim()
      .split("\n")
      .map((line) => EvalCaseSchema.parse(JSON.parse(line)));

  it("are valid, split correctly, unique, labeled synthetic, and 40-60 cases in total", () => {
    const dev = load("dev");
    const heldout = load("heldout");
    expect(dev.every((c) => c.split === "dev")).toBe(true);
    expect(heldout.every((c) => c.split === "heldout")).toBe(true);
    const all = [...dev, ...heldout];
    expect(all.length).toBeGreaterThanOrEqual(40);
    expect(all.length).toBeLessThanOrEqual(60);
    expect(new Set(all.map((c) => c.id)).size).toBe(all.length);
    expect(all.every((c) => c.synthetic)).toBe(true);
  });

  it("keep noMatch consistent with labeled sources and cover the required case types", () => {
    const all = [...load("dev"), ...load("heldout")];
    for (const c of all) {
      expect(c.labels.noMatch).toBe(c.labels.relevantSourceIds.length === 0);
    }
    const categories = new Set(all.map((c) => c.labels.category));
    for (const required of ["bug", "duplicate", "feature_request", "question", "unclear"]) {
      expect(categories.has(required as never)).toBe(true);
    }
    expect(all.some((c) => c.labels.tags.includes("unsupported_claim"))).toBe(true);
    expect(all.some((c) => c.labels.noMatch)).toBe(true);
    expect(all.some((c) => c.labels.underspecified)).toBe(true);
  });
});
