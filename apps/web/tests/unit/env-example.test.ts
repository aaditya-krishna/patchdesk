import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const example = fs.readFileSync(path.join(repoRoot, ".env.example"), "utf8");

/** Set by the platform, a test command, or the code itself (for Git), not by a developer's .env. */
const NOT_CONFIGURATION = new Set(["CI", "NODE_ENV", "GIT_CONFIG_COUNT"]);

/** Reads of an environment variable by a literal name, in TypeScript and in the worker's config. */
const READS = [
  /\benv\.([A-Z][A-Z0-9_]+)/g,
  /\benv\[\s*"([A-Z][A-Z0-9_]+)"\s*\]/g,
  /\bintFromEnv\(\s*env,\s*"([A-Z][A-Z0-9_]+)"/g,
  /\bvalues\.get\(\s*"([A-Z][A-Z0-9_]+)"/g,
  /\brequired\(\s*"([A-Z][A-Z0-9_]+)"\s*\)/g,
];

function variablesReadByTheCode(): Map<string, string> {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 30_000,
  })
    .split("\n")
    .filter((file) => /\.(ts|tsx|mjs|py)$/.test(file))
    // worker/agent runs in containers: the worker sets those variables itself.
    .filter((file) => !/(^|\/)tests?\/|\.test\.ts$|^worker\/agent\/|^\./.test(file));
  const found = new Map<string, string>();
  for (const file of files) {
    const full = path.join(repoRoot, file);
    if (!fs.existsSync(full)) {
      continue;
    }
    const source = fs.readFileSync(full, "utf8");
    for (const pattern of READS) {
      for (const match of source.matchAll(pattern)) {
        found.set(match[1] ?? "", file);
      }
    }
  }
  return found;
}

describe(".env.example", () => {
  it("lists every environment variable the code reads", () => {
    const variables = variablesReadByTheCode();
    // Guards against the patterns silently matching nothing.
    for (const known of ["DATABASE_URL", "PATCHDESK_WORKER_TOKEN", "PATCHDESK_RUN_MAX_TURNS"]) {
      expect(variables.has(known)).toBe(true);
    }
    const missing = [...variables]
      .filter(([name]) => !NOT_CONFIGURATION.has(name))
      .filter(([name]) => !new RegExp(`^(# )?${name}=`, "m").test(example))
      .map(([name, file]) => `${name} (${file})`);
    expect(missing).toEqual([]);
  });

  it("has no values for secrets", () => {
    const filled = example
      .split(/\r?\n/)
      .filter((line) => /^(# )?[A-Z0-9_]*(SECRET|TOKEN|API_KEY)=\S/.test(line));
    expect(filled).toEqual([]);
  });
});
