/**
 * PatchDesk eval command.
 *
 *   pnpm evals --split dev [--triage fixture|claude|none] [--triage-context assembled|ticket-only]
 *              [--retrievers keyword,semantic] [--triage-retriever semantic|keyword] [--label NAME]
 *   pnpm evals --split heldout --confirm-heldout ...
 *
 * Writes evals/reports/<date>-<split>-<label>.md and .json, and records the run
 * in EvalRun/EvalResult. Held-out runs require --confirm-heldout: never tune on them.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { config as loadEnv } from "dotenv";

import { disconnectDb, getDb } from "../apps/web/lib/db/client";
import { getEmbeddingProvider } from "../apps/web/lib/embeddings";
import { loadCorpus } from "../apps/web/lib/knowledge/corpus";
import { TRIAGE_PROMPT_VERSION } from "../apps/web/lib/llm/triage-prompt";
import {
  createKeywordRetriever,
  createSemanticRetriever,
  ticketQuery,
  type Retriever,
} from "../apps/web/lib/services/retrieval";
import { getTriageAdapter, runTriage, type TriageAdapter } from "../apps/web/lib/services/triage";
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
import { EvalCaseSchema, SPLITS, type EvalCase, type Split } from "./schema";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
loadEnv({ path: path.join(repoRoot, ".env"), quiet: true });

const K = 5;

interface Options {
  split: Split;
  triage: "fixture" | "claude" | "none";
  triageContext: "assembled" | "ticket-only";
  retrievers: ("keyword" | "semantic")[];
  triageRetriever: "keyword" | "semantic";
  label: string;
}

function parseOptions(): Options {
  const { values } = parseArgs({
    options: {
      split: { type: "string" },
      triage: { type: "string", default: "fixture" },
      "triage-context": { type: "string", default: "assembled" },
      retrievers: { type: "string", default: "keyword,semantic" },
      "triage-retriever": { type: "string", default: "semantic" },
      label: { type: "string" },
      "confirm-heldout": { type: "boolean", default: false },
    },
  });
  const split = values.split as Split | undefined;
  if (!split || !SPLITS.includes(split)) {
    throw new Error("--split dev|heldout is required");
  }
  if (split === "heldout" && !values["confirm-heldout"]) {
    throw new Error(
      "Held-out runs need --confirm-heldout. Run them only after dev tuning is frozen, and never tune on the result.",
    );
  }
  const triage = values.triage as Options["triage"];
  if (!["fixture", "claude", "none"].includes(triage)) {
    throw new Error("--triage must be fixture, claude, or none");
  }
  const triageContext = values["triage-context"] as Options["triageContext"];
  if (!["assembled", "ticket-only"].includes(triageContext)) {
    throw new Error("--triage-context must be assembled or ticket-only");
  }
  const retrievers = (values.retrievers ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean) as Options["retrievers"];
  if (!retrievers.every((name) => name === "keyword" || name === "semantic")) {
    throw new Error("--retrievers accepts keyword and/or semantic");
  }
  const triageRetriever = values["triage-retriever"] as Options["triageRetriever"];
  if (!["keyword", "semantic"].includes(triageRetriever)) {
    throw new Error("--triage-retriever must be keyword or semantic");
  }
  const label = values.label ?? `${triage}-${triageContext}`;
  if (!/^[a-z0-9-]+$/.test(label)) {
    throw new Error("--label may contain only lowercase letters, digits, and dashes");
  }
  return { split, triage, triageContext, retrievers, triageRetriever, label };
}

function loadDataset(split: Split): { cases: EvalCase[]; hash: string; file: string } {
  const file = path.join(here, "datasets", `${split}.jsonl`);
  const raw = fs.readFileSync(file, "utf8");
  const cases = raw
    .trim()
    .split("\n")
    .map((line, index) => {
      const parsed = EvalCaseSchema.safeParse(JSON.parse(line));
      if (!parsed.success) {
        throw new Error(`${file}:${index + 1}: ${parsed.error.message}`);
      }
      return parsed.data;
    });
  return { cases, hash: createHash("sha256").update(raw).digest("hex"), file };
}

/** Refuses to run when eval text is in the corpus or the database corpus is stale. */
async function checkCorpus(cases: readonly EvalCase[]): Promise<{ documents: number }> {
  const db = getDb();
  const files = await loadCorpus(path.join(repoRoot, "knowledge"), repoRoot);
  const stored = await db.knowledgeDocument.findMany({ select: { id: true, content: true } });
  const storedById = new Map(stored.map((document) => [document.id, document.content]));
  const stale = files.filter((document) => storedById.get(document.id) !== document.content);
  if (stale.length > 0 || stored.length !== files.length) {
    throw new Error(
      "The database corpus differs from knowledge/. Run `pnpm knowledge:ingest` first.",
    );
  }
  const chunks = await db.documentChunk.findMany({ select: { content: true } });
  const leaks = findLeaks(cases, [
    ...stored.map((d) => d.content),
    ...chunks.map((c) => c.content),
  ]);
  if (leaks.length > 0) {
    throw new Error(
      `Eval leakage: these cases appear in the retrieval corpus: ${leaks.join(", ")}`,
    );
  }
  return { documents: stored.length };
}

function buildRetriever(name: "keyword" | "semantic"): Retriever {
  if (name === "keyword") {
    return createKeywordRetriever();
  }
  const embedder = getEmbeddingProvider();
  if (!embedder) {
    throw new Error("Semantic retrieval requested but EMBEDDING_PROVIDER is not set");
  }
  if (embedder.kind === "fixture") {
    throw new Error("Refusing to evaluate with the FIXTURE embedding provider");
  }
  return createSemanticRetriever(embedder);
}

interface RetrievalCaseResult {
  caseId: string;
  retrieved: { sourceId: string; score: number }[];
  recall: number | null;
  hit: boolean | null;
  rr: number | null;
  topScore: number | null;
}

async function evaluateRetrieval(retriever: Retriever, cases: readonly EvalCase[]) {
  const results: RetrievalCaseResult[] = [];
  for (const evalCase of cases) {
    const retrieved = (await retriever.search(ticketQuery(evalCase), K)).map((source) => ({
      sourceId: source.sourceId,
      score: source.score,
    }));
    const ids = retrieved.map((item) => item.sourceId);
    const relevant = evalCase.labels.relevantSourceIds;
    results.push({
      caseId: evalCase.id,
      retrieved,
      recall: relevant.length > 0 ? recallAtK(relevant, ids, K) : null,
      hit: relevant.length > 0 ? hitAtK(relevant, ids, K) : null,
      rr: relevant.length > 0 ? reciprocalRank(relevant, ids) : null,
      topScore: retrieved[0]?.score ?? null,
    });
  }
  const labeled = results.filter((result) => result.recall !== null);
  const noMatch = results.filter((result) => result.recall === null);
  return {
    results,
    summary: {
      retriever: retriever.name,
      description: retriever.description,
      labeledCases: labeled.length,
      recallAt5: mean(labeled.map((r) => r.recall ?? 0)),
      hitAt5: mean(labeled.map((r) => (r.hit ? 1 : 0))),
      mrr: mean(labeled.map((r) => r.rr ?? 0)),
      noMatchCases: noMatch.length,
      noMatchReturnedAnything: noMatch.filter((r) => r.retrieved.length > 0).length,
      noMatchMeanTopScore: mean(noMatch.flatMap((r) => (r.topScore === null ? [] : [r.topScore]))),
      labeledMeanTopScore: mean(labeled.flatMap((r) => (r.topScore === null ? [] : [r.topScore]))),
    },
  };
}

interface TriageCaseResult {
  caseId: string;
  expected: string;
  predicted: string | null;
  correct: boolean;
  ok: boolean;
  error: string | null;
  attempts: number;
  evidenceOffered: string[];
  evidenceCited: string[];
  missingInformation: string[];
  insufficientEvidence: boolean | null;
  underspecified: boolean;
  latencyMs: number;
  usage: { inputTokens: number; outputTokens: number } | null;
  servedModel: string | null;
  raw: unknown;
}

async function evaluateTriage(
  adapter: TriageAdapter,
  cases: readonly EvalCase[],
  evidenceRetriever: Retriever | null,
) {
  const results: TriageCaseResult[] = [];
  let notRunReason: string | null = null;
  for (const evalCase of cases) {
    const evidence = evidenceRetriever
      ? (await evidenceRetriever.search(ticketQuery(evalCase), K)).map((source) => ({
          sourceId: source.sourceId,
          title: source.title,
          excerpt: source.excerpt,
        }))
      : [];
    const started = performance.now();
    const outcome = await runTriage(adapter, {
      title: evalCase.title,
      body: evalCase.body,
      evidence,
    });
    const latencyMs = Math.round(performance.now() - started);
    // A failure on the very first case (credentials, network) means triage could not run at all.
    if (!outcome.ok && outcome.error.code === "adapter_error" && results.length === 0) {
      notRunReason = outcome.error.message;
      break;
    }
    results.push({
      caseId: evalCase.id,
      expected: evalCase.labels.category,
      predicted: outcome.ok ? outcome.result.category : null,
      correct: outcome.ok && outcome.result.category === evalCase.labels.category,
      ok: outcome.ok,
      error: outcome.ok ? null : `${outcome.error.code}: ${outcome.error.message}`,
      attempts: outcome.attempts,
      evidenceOffered: evidence.map((item) => item.sourceId),
      evidenceCited: outcome.ok ? outcome.result.evidenceSourceIds : [],
      missingInformation: outcome.ok ? outcome.result.missingInformation : [],
      insufficientEvidence: outcome.ok ? outcome.result.insufficientEvidence : null,
      underspecified: evalCase.labels.underspecified,
      latencyMs,
      usage: outcome.usage,
      servedModel: outcome.servedModel,
      raw: outcome.ok ? outcome.result : outcome.error,
    });
  }
  if (notRunReason !== null) {
    return { results: [], notRunReason, summary: null };
  }
  const under = results.filter((r) => r.underspecified);
  const wellSpecified = results.filter((r) => !r.underspecified);
  const categories = [...new Set(results.map((r) => r.expected))].sort();
  const usage = results.reduce(
    (total, r) => ({
      inputTokens: total.inputTokens + (r.usage?.inputTokens ?? 0),
      outputTokens: total.outputTokens + (r.usage?.outputTokens ?? 0),
    }),
    { inputTokens: 0, outputTokens: 0 },
  );
  return {
    results,
    notRunReason: null,
    summary: {
      cases: results.length,
      accuracy: mean(results.map((r) => (r.correct ? 1 : 0))),
      failures: results.filter((r) => !r.ok).length,
      perCategoryAccuracy: Object.fromEntries(
        categories.map((category) => [
          category,
          mean(results.filter((r) => r.expected === category).map((r) => (r.correct ? 1 : 0))),
        ]),
      ),
      confusion: confusionMatrix(
        results.map((r) => ({ expected: r.expected, predicted: r.predicted })),
      ),
      clarificationRateUnderspecified: mean(
        under.map((r) => (r.missingInformation.length > 0 ? 1 : 0)),
      ),
      clarificationRateWellSpecified: mean(
        wellSpecified.map((r) => (r.missingInformation.length > 0 ? 1 : 0)),
      ),
      insufficientEvidenceRate: mean(results.map((r) => (r.insufficientEvidence ? 1 : 0))),
      citedAnyEvidenceRate: mean(results.map((r) => (r.evidenceCited.length > 0 ? 1 : 0))),
      latencyMsP50: percentile(
        results.map((r) => r.latencyMs),
        50,
      ),
      latencyMsP95: percentile(
        results.map((r) => r.latencyMs),
        95,
      ),
      usage: adapter.kind === "fixture" ? null : usage,
      estimatedCostUsd: adapter.kind === "fixture" ? 0 : estimateCostUsd(adapter.model, usage),
    },
  };
}

function pct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function num(value: number | null, digits = 3): string {
  return value === null ? "n/a" : value.toFixed(digits);
}

async function main(): Promise<void> {
  const options = parseOptions();
  const { cases, hash, file } = loadDataset(options.split);
  const corpus = await checkCorpus(cases);
  const db = getDb();
  const embedder = getEmbeddingProvider();

  let adapter: TriageAdapter | null = null;
  if (options.triage !== "none") {
    adapter = getTriageAdapter({ ...process.env, PATCHDESK_TRIAGE_ADAPTER: options.triage });
  }
  const triageEvidenceRetriever =
    adapter && options.triageContext === "assembled"
      ? buildRetriever(options.triageRetriever)
      : null;

  const config = {
    split: options.split,
    label: options.label,
    datasetFile: path.relative(repoRoot, file).split(path.sep).join("/"),
    retrievers: options.retrievers,
    k: K,
    embeddingModel: embedder?.model ?? null,
    embeddingDimensions: embedder?.dimensions ?? null,
    corpusDocuments: corpus.documents,
    triage: adapter
      ? {
          adapter: adapter.kind,
          model: adapter.model,
          promptVersion: adapter.kind === "claude" ? TRIAGE_PROMPT_VERSION : null,
          effort:
            adapter.kind === "claude" ? (process.env["PATCHDESK_TRIAGE_EFFORT"] ?? "medium") : null,
          context: options.triageContext,
          evidenceRetriever: triageEvidenceRetriever?.description ?? null,
          evidenceLimit: triageEvidenceRetriever ? K : 0,
        }
      : null,
  };

  for (const evalCase of cases) {
    await db.evalCase.upsert({
      where: { id: evalCase.id },
      create: {
        id: evalCase.id,
        split: evalCase.split,
        synthetic: evalCase.synthetic,
        data: evalCase,
      },
      update: { split: evalCase.split, synthetic: evalCase.synthetic, data: evalCase },
    });
  }
  const run = await db.evalRun.create({
    data: { split: options.split, datasetSize: cases.length, datasetHash: hash, config },
  });

  const retrieval = [];
  for (const name of options.retrievers) {
    const evaluated = await evaluateRetrieval(buildRetriever(name), cases);
    retrieval.push(evaluated);
    await db.evalResult.createMany({
      data: evaluated.results.map((result) => ({
        runId: run.id,
        caseId: result.caseId,
        component: `retrieval:${name}`,
        output: result.retrieved,
        metrics: {
          recall: result.recall,
          hit: result.hit,
          rr: result.rr,
          topScore: result.topScore,
        },
      })),
    });
  }

  const triage = adapter ? await evaluateTriage(adapter, cases, triageEvidenceRetriever) : null;
  if (triage) {
    await db.evalResult.createMany({
      data: triage.results.map((result) => ({
        runId: run.id,
        caseId: result.caseId,
        component: "triage",
        output: JSON.parse(JSON.stringify(result.raw ?? null)) as object,
        metrics: {
          correct: result.correct,
          predicted: result.predicted,
          attempts: result.attempts,
          latencyMs: result.latencyMs,
          usage: result.usage,
          servedModel: result.servedModel,
          evidenceOffered: result.evidenceOffered,
          evidenceCited: result.evidenceCited,
        },
      })),
    });
  }

  const date = new Date().toISOString().slice(0, 10);
  const baseName = `${date}-${options.split}-${options.label}`;
  const summary = {
    runId: run.id,
    retrieval: retrieval.map((r) => r.summary),
    triage: triage
      ? (triage.summary ?? { notRun: true, reason: triage.notRunReason })
      : { notRun: true, reason: "triage disabled (--triage none)" },
  };

  const lines: string[] = [];
  lines.push(`# Eval report: ${options.split} split, ${options.label}`);
  lines.push("");
  lines.push(`- Date: ${new Date().toISOString()}`);
  lines.push(`- Run ID: \`${run.id}\``);
  lines.push(
    `- Dataset: \`${config.datasetFile}\`, ${cases.length} cases (all synthetic), sha256 \`${hash.slice(0, 16)}\``,
  );
  lines.push(`- Corpus: ${corpus.documents} documents (leakage check passed)`);
  lines.push(
    `- Embedding model: ${config.embeddingModel ?? "none"} (${config.embeddingDimensions ?? "-"}d)`,
  );
  lines.push(
    `- Triage: ${config.triage ? `${config.triage.adapter} \`${config.triage.model}\`, context ${config.triage.context}, evidence ${config.triage.evidenceRetriever ?? "none"}` : "not run"}`,
  );
  lines.push("");
  lines.push("## Retrieval (top 5, one result per source document)");
  lines.push("");
  lines.push(
    "| Retriever | Labeled cases | Recall@5 | Hit@5 | MRR | No-match cases | No-match returned results | No-match mean top score | Labeled mean top score |",
  );
  lines.push("|---|---|---|---|---|---|---|---|---|");
  for (const r of retrieval) {
    const s = r.summary;
    lines.push(
      `| ${s.retriever} (${s.description}) | ${s.labeledCases} | ${pct(s.recallAt5)} | ${pct(s.hitAt5)} | ${num(s.mrr)} | ${s.noMatchCases} | ${s.noMatchReturnedAnything}/${s.noMatchCases} | ${num(s.noMatchMeanTopScore)} | ${num(s.labeledMeanTopScore)} |`,
    );
  }
  lines.push("");
  lines.push(
    "Scores are not comparable across retrievers (ts_rank_cd vs. cosine similarity). No-match rows show whether a retriever returns plausible-looking results when nothing relevant exists, which is what a score threshold would have to filter.",
  );
  lines.push("");
  lines.push("## Triage");
  lines.push("");
  if (!triage || !triage.summary) {
    lines.push(`**not_run**: ${triage?.notRunReason ?? "triage disabled (--triage none)"}`);
  } else {
    const s = triage.summary;
    if (adapter?.kind === "fixture") {
      lines.push(
        "> **Fixture adapter.** These numbers measure deterministic keyword rules, not a model. They are a floor to compare real triage against.",
      );
      lines.push("");
    }
    lines.push(`| Metric | Value |`);
    lines.push(`|---|---|`);
    lines.push(
      `| Category accuracy | ${pct(s.accuracy)} (${triage.results.filter((r) => r.correct).length}/${s.cases}) |`,
    );
    lines.push(`| Failed (invalid output or error) | ${s.failures} |`);
    lines.push(
      `| Clarification rate, underspecified tickets | ${pct(s.clarificationRateUnderspecified)} |`,
    );
    lines.push(
      `| Clarification rate, well-specified tickets | ${pct(s.clarificationRateWellSpecified)} |`,
    );
    lines.push(`| Reported insufficient evidence | ${pct(s.insufficientEvidenceRate)} |`);
    lines.push(`| Cited any evidence | ${pct(s.citedAnyEvidenceRate)} |`);
    lines.push(
      `| Latency p50 / p95 | ${s.latencyMsP50 ?? "n/a"} ms / ${s.latencyMsP95 ?? "n/a"} ms |`,
    );
    lines.push(
      `| Tokens (input / output) | ${s.usage ? `${s.usage.inputTokens} / ${s.usage.outputTokens}` : "n/a (no model call)"} |`,
    );
    lines.push(
      `| Estimated cost | ${s.estimatedCostUsd === null ? "unknown model price" : `$${s.estimatedCostUsd.toFixed(4)} (upper bound)`} |`,
    );
    lines.push("");
    lines.push("Per-category accuracy:");
    lines.push("");
    lines.push("| Expected category | Accuracy | Predicted as |");
    lines.push("|---|---|---|");
    for (const [category, accuracy] of Object.entries(s.perCategoryAccuracy)) {
      const row = s.confusion[category] ?? {};
      const predicted = Object.entries(row)
        .map(([key, count]) => `${key}: ${count}`)
        .join(", ");
      lines.push(`| ${category} | ${pct(accuracy)} | ${predicted} |`);
    }
    lines.push("");
    lines.push("<details><summary>Per-case triage results</summary>");
    lines.push("");
    lines.push("| Case | Expected | Predicted | Missing info items | Cited |");
    lines.push("|---|---|---|---|---|");
    for (const r of triage.results) {
      lines.push(
        `| ${r.caseId} | ${r.expected} | ${r.predicted ?? `(failed: ${r.error ?? ""})`} | ${r.missingInformation.length} | ${r.evidenceCited.join(", ") || "-"} |`,
      );
    }
    lines.push("");
    lines.push("</details>");
  }
  lines.push("");
  lines.push("## Limitations");
  lines.push("");
  lines.push(
    `- ${cases.length} synthetic cases written by the project author, and a synthetic ${corpus.documents}-document corpus. Results do not predict behavior on real tickets.`,
  );
  lines.push(
    "- The corpus and the eval tickets were written by the same author, so they likely share vocabulary. This probably flatters keyword retrieval more than semantic retrieval.",
  );
  lines.push("- One run. No variance estimate; differences of a few cases are within noise.");
  lines.push(
    "- Relevance labels were assigned by one person and may be incomplete (a retriever can be penalized for a relevant source nobody labeled).",
  );
  lines.push(
    '- Clarification is measured as "listed at least one missing-information item", not whether the items were the right ones.',
  );
  lines.push(
    "- This report states measurements only; it does not establish why one configuration differs from another.",
  );
  lines.push("");

  const reportDir = path.join(here, "reports");
  fs.mkdirSync(reportDir, { recursive: true });
  const markdownPath = path.join(reportDir, `${baseName}.md`);
  fs.writeFileSync(markdownPath, lines.join("\n"), "utf8");
  fs.writeFileSync(
    path.join(reportDir, `${baseName}.json`),
    `${JSON.stringify({ config, summary, retrieval: retrieval.map((r) => r.results), triage: triage?.results ?? [] }, null, 2)}\n`,
    "utf8",
  );
  await db.evalRun.update({
    where: { id: run.id },
    data: {
      finishedAt: new Date(),
      summary: JSON.parse(JSON.stringify(summary)) as object,
      reportPath: path.relative(repoRoot, markdownPath).split(path.sep).join("/"),
    },
  });
  console.log(`Report written to ${path.relative(repoRoot, markdownPath)}`);
  console.log(JSON.stringify(summary, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    void disconnectDb();
  });
