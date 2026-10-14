import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { config as loadEnv, parse as parseEnv } from "dotenv";
import { Client } from "pg";

/**
 * Migrates and empties the e2e database. Runs as the first step of the
 * Playwright webServer command, because Playwright starts the web server
 * before globalSetup and the app must not see an unmigrated database.
 */
async function prepareE2eDatabase(): Promise<void> {
  loadEnv({ quiet: true });
  const url = process.env["E2E_DATABASE_URL"];
  if (!url) {
    throw new Error("E2E_DATABASE_URL is not set; Playwright needs a disposable database");
  }
  // Compare against the development URL in .env: inside the webServer command,
  // DATABASE_URL is intentionally already set to the e2e database.
  const devUrl = fs.existsSync(".env")
    ? parseEnv(fs.readFileSync(".env"))["DATABASE_URL"]
    : undefined;
  if (url === devUrl) {
    throw new Error("E2E_DATABASE_URL must differ from DATABASE_URL: the e2e suite wipes tables");
  }
  const prismaCli = path.resolve("node_modules", "prisma", "build", "index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
    timeout: 120_000,
  });
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('TRUNCATE TABLE "Ticket", "KnowledgeDocument", "DocumentChunk" CASCADE');
  } finally {
    await client.end();
  }
}

prepareE2eDatabase().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
