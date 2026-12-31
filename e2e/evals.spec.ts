import { expect, test } from "@playwright/test";
import { Client } from "pg";

test.describe("evaluation results (fixture mode)", () => {
  let client: Client;

  test.beforeEach(async () => {
    client = new Client({ connectionString: process.env["E2E_DATABASE_URL"] });
    await client.connect();
    await client.query('DELETE FROM "EvalRun"');
  });

  test.afterEach(async () => {
    await client.query('DELETE FROM "EvalRun"');
    await client.end();
  });

  test("shows saved results with a fixture label, and unmeasured values as such", async ({
    page,
  }) => {
    await page.goto("/tickets");
    await page.getByRole("link", { name: "Evals" }).click();
    await expect(page.getByTestId("no-evals")).toBeVisible();

    const config = { label: "e2e-run", runner: "fixture" };
    const summary = {
      patch: [
        {
          variant: "full",
          cases: 2,
          expectedResults: 1,
          meanSeconds: 12,
          totalCostUsd: null,
          models: [],
        },
      ],
      notRun: ["injection: no agent"],
    };
    await client.query(
      `INSERT INTO "EvalRun" ("id", "split", "datasetSize", "datasetHash", "config", "summary", "finishedAt")
       VALUES (gen_random_uuid(), 'patch', 2, $1, $2, $3, now())`,
      ["b".repeat(64), JSON.stringify(config), JSON.stringify(summary)],
    );
    await page.reload();
    const list = page.getByTestId("eval-list");
    await expect(list.getByTestId("eval-fixture-badge")).toBeVisible();
    await expect(list).toContainText("not measured");
    await expect(list).toContainText("not_run: injection: no agent");

    await page.getByRole("link", { name: "e2e-run" }).click();
    await expect(page.getByRole("heading", { name: "e2e-run" })).toBeVisible();
    await expect(page.getByTestId("eval-results")).toBeVisible();
  });
});
