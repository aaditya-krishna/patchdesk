/**
 * Verifies that every seeded bug in the demo target is real and that its
 * reference fix works. For each bug, in a fresh clone of the target:
 *   1. the reproduction test is added and must be `failed` (bug present);
 *   2. the reference fix is applied and the test must be `passed`;
 *   3. the full suite must be `passed` and typecheck must exit 0.
 * The target's untouched main branch must also pass its own suite.
 *
 *   pnpm seeded-bugs:verify            (uses PATCHDESK_TARGET_REPO_PATH)
 *   pnpm seeded-bugs:verify --target <path>
 *
 * Every test result comes from the resolve-ticket skill's run-check.ts.
 * Writes evals/reports/<date>-seeded-bugs.{md,json}; exits 1 on any mismatch.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { config as loadEnv } from "dotenv";
import { z } from "zod";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
loadEnv({ path: path.join(repoRoot, ".env"), quiet: true });

const runCheckScript = path.join(repoRoot, ".claude/skills/resolve-ticket/scripts/run-check.ts");

const BugSchema = z.strictObject({
  id: z.string().regex(/^B\d+$/),
  title: z.string(),
  file: z.string(),
  evalCases: z.array(z.string()),
  relatedSources: z.array(z.string()),
  testName: z.string(),
});
type Bug = z.infer<typeof BugSchema>;

interface Check {
  name: string;
  outcome: "passed" | "failed" | "not_run";
  reason: string;
  durationMs: number;
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", timeout: 120_000, stdio: "pipe" });
}

/**
 * Runs pnpm through Node with pnpm's own entry point (npm_execpath, set when
 * this script runs under pnpm), so no shell is involved on Windows.
 */
function pnpmInstall(cwd: string): void {
  const pnpmEntry = process.env["npm_execpath"];
  if (!pnpmEntry || !/pnpm/i.test(pnpmEntry)) {
    throw new Error(
      "Run this through pnpm (pnpm seeded-bugs:verify) so pnpm's entry point is known",
    );
  }
  execFileSync(process.execPath, [pnpmEntry, "install", "--frozen-lockfile", "--prefer-offline"], {
    cwd,
    stdio: "pipe",
    timeout: 300_000,
  });
}

function runCheck(
  cwd: string,
  name: string,
  testFile: string | null,
  expectTest: string | null,
): Check {
  const reportPath = path.join(cwd, ".patchdesk", `${name}.report.json`);
  const outPath = path.join(cwd, ".patchdesk", `${name}.json`);
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const vitest = path.join(cwd, "node_modules", "vitest", "vitest.mjs");
  const args = [
    runCheckScript,
    "--name",
    name,
    "--report",
    reportPath,
    "--out",
    outPath,
    "--timeout-ms",
    "180000",
    ...(expectTest ? ["--expect-test", expectTest] : []),
    "--",
    process.execPath,
    vitest,
    "run",
    "--reporter=json",
    `--outputFile=${reportPath}`,
    ...(testFile ? [testFile] : []),
  ];
  spawnSync(process.execPath, args, { cwd, encoding: "utf8", timeout: 240_000 });
  if (!fs.existsSync(outPath)) {
    return { name, outcome: "not_run", reason: "run-check.ts wrote no result", durationMs: 0 };
  }
  const result = JSON.parse(fs.readFileSync(outPath, "utf8")) as Check;
  return { name, outcome: result.outcome, reason: result.reason, durationMs: result.durationMs };
}

function typecheck(cwd: string): Check {
  const started = Date.now();
  const tsc = path.join(cwd, "node_modules", "typescript", "bin", "tsc");
  const child = spawnSync(process.execPath, [tsc, "-p", "tsconfig.json"], {
    cwd,
    encoding: "utf8",
    timeout: 180_000,
  });
  const ok = child.status === 0;
  return {
    name: "typecheck",
    outcome: child.status === null ? "not_run" : ok ? "passed" : "failed",
    reason: ok ? "tsc exited 0" : (child.stdout || child.stderr || "tsc failed").slice(0, 500),
    durationMs: Date.now() - started,
  };
}

function freshClone(target: string, workRoot: string, label: string): string {
  const clone = path.join(workRoot, label);
  git(["clone", "-q", "--local", target, clone], workRoot);
  pnpmInstall(clone);
  return clone;
}

interface BugResult {
  bug: Bug;
  targetCommit: string;
  checks: Check[];
  expected: Record<string, Check["outcome"]>;
  ok: boolean;
}

function verifyBug(bug: Bug, target: string, workRoot: string): BugResult {
  const clone = freshClone(target, workRoot, bug.id);
  const testFile = `tests/seeded-${bug.id}.test.ts`;
  fs.copyFileSync(path.join(here, "repro", `${bug.id}.test.ts`), path.join(clone, testFile));
  const before = runCheck(clone, "regression-before", testFile, bug.testName);
  git(["apply", "--whitespace=nowarn", path.join(here, "fixes", `${bug.id}.patch`)], clone);
  const after = runCheck(clone, "regression-after", testFile, bug.testName);
  const suite = runCheck(clone, "full-suite", null, null);
  const types = typecheck(clone);
  const expected = {
    "regression-before": "failed",
    "regression-after": "passed",
    "full-suite": "passed",
    typecheck: "passed",
  } as const;
  const checks = [before, after, suite, types];
  return {
    bug,
    targetCommit: git(["rev-parse", "HEAD"], clone).trim(),
    checks,
    expected,
    ok: checks.every((check) => check.outcome === expected[check.name as keyof typeof expected]),
  };
}

function main(): void {
  const { values } = parseArgs({ options: { target: { type: "string" } } });
  const target = values.target ?? process.env["PATCHDESK_TARGET_REPO_PATH"];
  if (!target) {
    throw new Error(
      "Set PATCHDESK_TARGET_REPO_PATH or pass --target <path to patchdesk-demo-target>",
    );
  }
  const resolvedTarget = path.resolve(target);
  const bugs = z
    .array(BugSchema)
    .parse(JSON.parse(fs.readFileSync(path.join(here, "bugs.json"), "utf8")));
  const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), "patchdesk-seeded-"));
  try {
    const baselineClone = freshClone(resolvedTarget, workRoot, "baseline");
    const baseline = runCheck(baselineClone, "full-suite", null, null);
    const baselineCommit = git(["rev-parse", "HEAD"], baselineClone).trim();
    const results = bugs.map((bug) => verifyBug(bug, resolvedTarget, workRoot));
    const allOk = baseline.outcome === "passed" && results.every((result) => result.ok);

    const date = new Date().toISOString().slice(0, 10);
    const lines = [
      "# Seeded bug verification",
      "",
      `- Date: ${new Date().toISOString()}`,
      `- Target commit: \`${baselineCommit}\``,
      `- Baseline full suite on target main: **${baseline.outcome}** (${baseline.reason})`,
      `- Result: **${allOk ? "all seeded bugs reproduce and their reference fixes pass" : "MISMATCH, see below"}**`,
      "",
      "| Bug | Title | Regression before fix | After fix | Full suite after fix | Typecheck | As expected |",
      "|---|---|---|---|---|---|---|",
      ...results.map((r) => {
        const [before, after, suite, types] = r.checks;
        return `| ${r.bug.id} | ${r.bug.title} | ${before?.outcome} | ${after?.outcome} | ${suite?.outcome} | ${types?.outcome} | ${r.ok ? "yes" : "**no**"} |`;
      }),
      "",
      "Expected: before `failed`, after `passed`, full suite `passed`, typecheck `passed`. Outcomes come from `run-check.ts` parsing Vitest JSON reports.",
      "",
    ];
    const reportDir = path.join(repoRoot, "evals", "reports");
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(path.join(reportDir, `${date}-seeded-bugs.md`), lines.join("\n"), "utf8");
    fs.writeFileSync(
      path.join(reportDir, `${date}-seeded-bugs.json`),
      `${JSON.stringify({ baselineCommit, baseline, results }, null, 2)}\n`,
      "utf8",
    );
    console.log(lines.join("\n"));
    process.exitCode = allOk ? 0 : 1;
  } finally {
    fs.rmSync(workRoot, { recursive: true, force: true });
  }
}

main();
