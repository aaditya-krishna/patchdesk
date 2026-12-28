import path from "node:path";
import { fileURLToPath } from "node:url";

import { config as loadEnv } from "dotenv";
import { defineConfig } from "vitest/config";

const webRoot = path.dirname(fileURLToPath(import.meta.url));
loadEnv({ path: path.resolve(webRoot, "../../.env"), quiet: true });

const resolve = {
  alias: {
    "@": webRoot,
    // The real package throws outside React Server Components.
    "server-only": path.resolve(webRoot, "tests/stubs/server-only.ts"),
  },
};

export default defineConfig({
  test: {
    projects: [
      {
        resolve,
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        resolve,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          environment: "node",
          globalSetup: ["tests/integration/global-setup.ts"],
          // Tests share one database; run files one at a time.
          fileParallelism: false,
          env: {
            // Never the development database: integration tests wipe tables.
            DATABASE_URL: process.env["TEST_DATABASE_URL"] ?? "",
            PATCHDESK_FIXTURE_MODE: "false",
            PATCHDESK_TRIAGE_ADAPTER: "fixture",
            // The semantic retriever would download its model on a fresh machine.
            PATCHDESK_RETRIEVER: "keyword",
          },
        },
      },
    ],
  },
});
