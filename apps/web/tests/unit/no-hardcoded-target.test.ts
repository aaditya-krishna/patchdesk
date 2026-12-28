import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Tracked files, plus untracked files that are not ignored. */
function repoFiles(): string[] {
  const output = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 30_000,
  });
  return output.split("\n").filter(Boolean);
}

describe("target repository location", () => {
  it("is never hardcoded: no file contains an absolute path to the demo target", () => {
    // A drive letter stands alone, unlike the "s:/" in https:// links.
    const pattern = /((?<![A-Za-z])[A-Za-z]:[\\/]|\/(home|Users)\/)[^"'`\s]*patchdesk-demo-target/;
    const name = "patchdesk-demo" + "-target";
    expect(pattern.test(`C:\\code\\${name}`) && pattern.test(`/home/dev/${name}`)).toBe(true);
    expect(pattern.test(`https://github.com/owner/${name}`)).toBe(false);
    const offenders = repoFiles().filter((file) => {
      const full = path.join(repoRoot, file);
      if (!fs.existsSync(full) || fs.statSync(full).size > 1_000_000) {
        return false;
      }
      return pattern.test(fs.readFileSync(full, "utf8"));
    });
    expect(offenders).toEqual([]);
  });

  it("answer keys are not part of the retrieval corpus", () => {
    const corpusFiles = repoFiles().filter((file) => file.startsWith("knowledge/"));
    for (const file of corpusFiles) {
      const text = fs.readFileSync(path.join(repoRoot, file), "utf8");
      expect(text).not.toMatch(/seeded B\d|ANSWER KEY|EV-\d{3}/);
    }
  });
});
