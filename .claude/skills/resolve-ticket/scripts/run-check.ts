#!/usr/bin/env node
/**
 * Runs one test command and classifies the result from the runner's JSON
 * report, never from the exit code alone (CLAUDE.md: "never fake a pass").
 *
 *   node run-check.ts --name <label> --report <path.json> [--expect-test <substring>]
 *                     [--timeout-ms <n>] [--out <result.json>] -- <command> [args...]
 *
 * The command must write a Vitest/Jest-style JSON report to --report, e.g.
 *   node node_modules/vitest/vitest.mjs run --reporter=json --outputFile=<path.json> <file>
 *
 * Outcome rules (also enforced by the unit tests):
 *   not_run - the command could not start, timed out, was killed, wrote no
 *             parseable report, ran zero tests, or did not run --expect-test.
 *   failed  - at least one test failed, or the runner exited non-zero even
 *             though no test failed (for example an unhandled error).
 *   passed  - tests ran, none failed, the expected test ran and passed, and
 *             the runner exited 0.
 *
 * Runs on Node 24+ directly (type stripping): erasable TypeScript only, no imports
 * outside node: built-ins.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

export type Outcome = "passed" | "failed" | "not_run";

export interface ProcessResult {
  /** Null when the process did not exit normally (failed to start, killed, timed out). */
  exitCode: number | null;
  timedOut: boolean;
  startError: string | null;
}

export interface ReportSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  /** Full test names with their status. */
  tests: { name: string; status: string }[];
}

export interface CheckResult {
  name: string;
  command: string[];
  outcome: Outcome;
  reason: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  report: ReportSummary | null;
  /** Last 4,000 characters of each stream, verbatim. Full logs belong in artifacts. */
  stdoutTail: string;
  stderrTail: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Parses a Vitest/Jest JSON report. Returns null if it is not one. */
export function parseReport(raw: string): ReportSummary | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (
    !isRecord(data) ||
    typeof data["numTotalTests"] !== "number" ||
    !Array.isArray(data["testResults"])
  ) {
    return null;
  }
  const tests: { name: string; status: string }[] = [];
  for (const file of data["testResults"]) {
    if (!isRecord(file) || !Array.isArray(file["assertionResults"])) {
      continue;
    }
    for (const assertion of file["assertionResults"]) {
      if (isRecord(assertion)) {
        const name =
          typeof assertion["fullName"] === "string"
            ? assertion["fullName"]
            : String(assertion["title"] ?? "");
        tests.push({ name, status: String(assertion["status"] ?? "unknown") });
      }
    }
  }
  const num = (key: string): number => (typeof data[key] === "number" ? (data[key] as number) : 0);
  return {
    total: num("numTotalTests"),
    passed: num("numPassedTests"),
    failed: num("numFailedTests"),
    skipped: num("numPendingTests") + num("numTodoTests"),
    tests,
  };
}

export function classify(
  processResult: ProcessResult,
  report: ReportSummary | null,
  expectTest: string | null,
): { outcome: Outcome; reason: string } {
  if (processResult.startError) {
    return { outcome: "not_run", reason: `command could not start: ${processResult.startError}` };
  }
  if (processResult.timedOut) {
    return { outcome: "not_run", reason: "command timed out" };
  }
  if (processResult.exitCode === null) {
    return { outcome: "not_run", reason: "command was killed before exiting" };
  }
  if (!report) {
    return { outcome: "not_run", reason: "no parseable JSON test report was written" };
  }
  const executed = report.passed + report.failed;
  if (report.total === 0 || executed === 0) {
    return { outcome: "not_run", reason: "no tests were executed" };
  }
  if (expectTest !== null) {
    const match = report.tests.find((test) => test.name.includes(expectTest));
    if (!match) {
      return { outcome: "not_run", reason: `expected test was not run: ${expectTest}` };
    }
    if (match.status === "failed") {
      return { outcome: "failed", reason: `expected test failed: ${match.name}` };
    }
    if (match.status !== "passed") {
      return { outcome: "not_run", reason: `expected test was ${match.status}: ${match.name}` };
    }
  }
  if (report.failed > 0) {
    return { outcome: "failed", reason: `${report.failed} of ${executed} executed tests failed` };
  }
  if (processResult.exitCode !== 0) {
    return {
      outcome: "failed",
      reason: `runner exited ${processResult.exitCode} although no test failed`,
    };
  }
  return { outcome: "passed", reason: `${report.passed} tests passed` };
}

const TAIL = 4_000;

interface Args {
  name: string;
  report: string;
  expectTest: string | null;
  timeoutMs: number;
  out: string | null;
  command: string[];
}

export function parseArgs(argv: readonly string[]): Args {
  const separator = argv.indexOf("--");
  if (separator === -1 || separator === argv.length - 1) {
    throw new Error("usage: run-check.ts --name N --report R [--expect-test T] -- <command...>");
  }
  const flags = argv.slice(0, separator);
  const value = (flag: string): string | null => {
    const index = flags.indexOf(flag);
    return index === -1 ? null : (flags[index + 1] ?? null);
  };
  const name = value("--name");
  const report = value("--report");
  if (!name || !report) {
    throw new Error("--name and --report are required");
  }
  const timeoutMs = Number(value("--timeout-ms") ?? 300_000);
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("--timeout-ms must be a positive integer");
  }
  return {
    name,
    report,
    expectTest: value("--expect-test"),
    timeoutMs,
    out: value("--out"),
    command: argv.slice(separator + 1),
  };
}

export function runCheck(args: Args): CheckResult {
  fs.rmSync(args.report, { force: true });
  const started = Date.now();
  const [executable, ...rest] = args.command;
  const child = spawnSync(executable ?? "", rest, {
    encoding: "utf8",
    timeout: args.timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    shell: false,
  });
  const durationMs = Date.now() - started;
  const timedOut =
    child.error !== undefined && (child.error as NodeJS.ErrnoException).code === "ETIMEDOUT";
  const processResult: ProcessResult = {
    exitCode: child.status,
    timedOut,
    startError: child.error && !timedOut ? child.error.message : null,
  };
  const report = fs.existsSync(args.report)
    ? parseReport(fs.readFileSync(args.report, "utf8"))
    : null;
  const { outcome, reason } = classify(processResult, report, args.expectTest);
  return {
    name: args.name,
    command: args.command,
    outcome,
    reason,
    exitCode: child.status,
    timedOut,
    durationMs,
    report,
    stdoutTail: (child.stdout ?? "").slice(-TAIL),
    stderrTail: (child.stderr ?? "").slice(-TAIL),
  };
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = runCheck(args);
    const json = JSON.stringify(result, null, 2);
    if (args.out) {
      fs.writeFileSync(args.out, `${json}\n`, "utf8");
    }
    process.stdout.write(`${json}\n`);
    process.exitCode = result.outcome === "passed" ? 0 : result.outcome === "failed" ? 1 : 2;
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
