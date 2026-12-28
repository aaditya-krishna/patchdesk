import { config as loadEnv } from "dotenv";
import { defineConfig, devices } from "@playwright/test";

import { E2E_WORKER_TOKEN } from "./e2e/worker-env";

loadEnv({ quiet: true });

const PORT = 3100;
const e2eDatabaseUrl = process.env["E2E_DATABASE_URL"] ?? "";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env["CI"]),
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec tsx e2e/prepare-db.ts && pnpm knowledge:ingest && pnpm --filter web dev --port ${PORT}`,
    url: `http://localhost:${PORT}/api/tickets`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      // Its own database (wiped by e2e/prepare-db.ts), never development data.
      DATABASE_URL: e2eDatabaseUrl,
      PATCHDESK_FIXTURE_MODE: "true",
      PATCHDESK_TRIAGE_ADAPTER: "fixture",
      PATCHDESK_WORKER_TOKEN: E2E_WORKER_TOKEN,
    },
  },
});
