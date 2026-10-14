import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

/** Applies migrations to the test database before integration tests run. */
export function setup(): void {
  const testUrl = process.env["TEST_DATABASE_URL"];
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL is not set; integration tests need a disposable database");
  }
  if (testUrl === process.env["DATABASE_URL"]) {
    throw new Error(
      "TEST_DATABASE_URL must differ from DATABASE_URL: integration tests wipe tables",
    );
  }
  // Run the Prisma CLI through the current Node binary: no shell, so no argument injection.
  const prismaCli = path.join(repoRoot, "node_modules", "prisma", "build", "index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    cwd: repoRoot,
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: "pipe",
    timeout: 120_000,
  });
}
