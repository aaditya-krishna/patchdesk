import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  classify,
  parseArgs,
  parseReport,
  type ProcessResult,
  type ReportSummary,
} from "../../../../.claude/skills/resolve-ticket/scripts/run-check";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const script = path.join(repoRoot, ".claude/skills/resolve-ticket/scripts/run-check.ts");

const exited = (exitCode: number): ProcessResult => ({
  exitCode,
  timedOut: false,
  startError: null,
});

function report(tests: { name: string; status: string }[]): ReportSummary {
  return {
    total: tests.length,
    passed: tests.filter((t) => t.status === "passed").length,
    failed: tests.filter((t) => t.status === "failed").length,
    skipped: tests.filter((t) => t.status === "skipped" || t.status === "pending").length,
    tests,
  };
}

describe("classify", () => {
  const green = report([{ name: "tasks completes by id", status: "passed" }]);

  it("never reports a pass without a parsed report", () => {
    expect(classify(exited(0), null, null).outcome).toBe("not_run");
  });

  it("treats start errors, timeouts, and kills as not_run", () => {
    expect(
      classify({ exitCode: null, timedOut: false, startError: "ENOENT" }, green, null).outcome,
    ).toBe("not_run");
    expect(
      classify({ exitCode: null, timedOut: true, startError: null }, green, null).outcome,
    ).toBe("not_run");
    expect(
      classify({ exitCode: null, timedOut: false, startError: null }, green, null).outcome,
    ).toBe("not_run");
  });

  it("treats zero executed tests (all skipped) as not_run", () => {
    expect(classify(exited(0), report([]), null).outcome).toBe("not_run");
    expect(classify(exited(0), report([{ name: "a", status: "skipped" }]), null).outcome).toBe(
      "not_run",
    );
  });

  it("reports failures, and a non-zero exit with no failing test, as failed", () => {
    const red = report([
      { name: "a", status: "passed" },
      { name: "b", status: "failed" },
    ]);
    expect(classify(exited(1), red, null).outcome).toBe("failed");
    expect(classify(exited(1), green, null)).toEqual({
      outcome: "failed",
      reason: "runner exited 1 although no test failed",
    });
  });

  it("requires the expected regression test to have run and passed", () => {
    expect(classify(exited(0), green, "completes by id").outcome).toBe("passed");
    expect(classify(exited(0), green, "missing test").outcome).toBe("not_run");
    const skipped = report([
      { name: "other", status: "passed" },
      { name: "regression", status: "skipped" },
    ]);
    expect(classify(exited(0), skipped, "regression").outcome).toBe("not_run");
    const failing = report([{ name: "regression", status: "failed" }]);
    expect(classify(exited(1), failing, "regression").outcome).toBe("failed");
  });

  it("passes only when tests ran, none failed, and the runner exited 0", () => {
    expect(classify(exited(0), green, null)).toEqual({
      outcome: "passed",
      reason: "1 tests passed",
    });
  });
});

describe("parseReport", () => {
  it("reads a Vitest JSON report", () => {
    const parsed = parseReport(
      JSON.stringify({
        numTotalTests: 2,
        numPassedTests: 1,
        numFailedTests: 1,
        numPendingTests: 0,
        numTodoTests: 0,
        testResults: [
          {
            assertionResults: [
              { fullName: "tasks a", status: "passed" },
              { fullName: "tasks b", status: "failed" },
            ],
          },
        ],
      }),
    );
    expect(parsed).toEqual({
      total: 2,
      passed: 1,
      failed: 1,
      skipped: 0,
      tests: [
        { name: "tasks a", status: "passed" },
        { name: "tasks b", status: "failed" },
      ],
    });
  });

  it("returns null for anything that is not a report", () => {
    expect(parseReport("")).toBeNull();
    expect(parseReport("not json")).toBeNull();
    expect(parseReport(JSON.stringify({ success: true }))).toBeNull();
  });
});

describe("parseArgs", () => {
  it("requires a command after --", () => {
    expect(() => parseArgs(["--name", "x", "--report", "r.json"])).toThrow();
    expect(parseArgs(["--name", "x", "--report", "r.json", "--", "npx", "vitest"]).command).toEqual(
      ["npx", "vitest"],
    );
  });
});

describe("run-check.ts as a script (real subprocesses)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "run-check-"));
  const reportPath = path.join(dir, "report.json");

  function run(command: string[]): { status: number | null; outcome: string } {
    const child = spawnSync(
      process.execPath,
      [script, "--name", "t", "--report", reportPath, "--timeout-ms", "20000", "--", ...command],
      { encoding: "utf8", timeout: 60_000 },
    );
    const parsed = JSON.parse(child.stdout) as { outcome: string };
    return { status: child.status, outcome: parsed.outcome };
  }

  it("reports not_run when the command exits 0 but writes no report", () => {
    expect(run([process.execPath, "-e", "process.exit(0)"])).toEqual({
      status: 2,
      outcome: "not_run",
    });
  });

  it("reports not_run when the command does not exist", () => {
    expect(run(["definitely-not-a-real-command-xyz"]).outcome).toBe("not_run");
  });

  it("reports passed from a real report written by the command", () => {
    const writer = `require("fs").writeFileSync(${JSON.stringify(reportPath)}, JSON.stringify({numTotalTests:1,numPassedTests:1,numFailedTests:0,numPendingTests:0,numTodoTests:0,testResults:[{assertionResults:[{fullName:"x",status:"passed"}]}]}))`;
    expect(run([process.execPath, "-e", writer])).toEqual({ status: 0, outcome: "passed" });
  });

  it("does not reuse a stale report from an earlier run", () => {
    fs.writeFileSync(
      reportPath,
      JSON.stringify({ numTotalTests: 1, numPassedTests: 1, testResults: [] }),
    );
    expect(run([process.execPath, "-e", "process.exit(0)"]).outcome).toBe("not_run");
  });
});

describe("SKILL.md", () => {
  it("documents a check command that starts without a shell on every platform", () => {
    const skill = fs.readFileSync(
      path.join(repoRoot, ".claude/skills/resolve-ticket/SKILL.md"),
      "utf8",
    );
    const command = / -- (\S+) /.exec(skill.slice(skill.indexOf("--expect-test")))?.[1];
    // On Windows, npx and pnpm are .cmd files. spawn cannot start those without a shell.
    expect(command).toBe("node");
  });
});
