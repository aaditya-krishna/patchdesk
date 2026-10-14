import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * Regression guard for the M3 bug where `pnpm dev` never saw the root .env
 * (loadEnvConfig in next.config.ts does not reach the Next.js 16 server
 * runtime). Static check of the wiring; the runtime behavior was verified
 * manually against a live dev server (docs/ENGINEERING_LOG.md, M3).
 */
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

describe("Next.js launcher wiring", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(webRoot, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };

  it.each(["dev", "build", "start"])(
    "the %s script starts Next.js through the launcher",
    (name) => {
      expect(pkg.scripts[name]).toBe(`node scripts/next-with-root-env.mjs ${name}`);
    },
  );

  it("loads the repository root .env without overriding existing variables", () => {
    const launcher = fs.readFileSync(path.join(webRoot, "scripts/next-with-root-env.mjs"), "utf8");
    expect(launcher).toContain('path.resolve(webRoot, "../../.env")');
    expect(launcher).not.toMatch(/override:\s*true/);
    expect(launcher).toContain("env: process.env");
  });

  it("next.config.ts no longer relies on loadEnvConfig", () => {
    const config = fs.readFileSync(path.join(webRoot, "next.config.ts"), "utf8");
    expect(config).not.toContain("loadEnvConfig(");
  });
});
