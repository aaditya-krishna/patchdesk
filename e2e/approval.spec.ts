import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { expect, test } from "@playwright/test";

import { E2E_WORKER_TOKEN } from "./worker-env";

const run = promisify(execFile);

/** A throwaway Git repository, so this test does not depend on the demo target. */
async function createTargetRepo(root: string): Promise<string> {
  const repo = path.join(root, "target");
  await mkdir(repo);
  await writeFile(path.join(repo, "README.md"), "e2e target\n");
  const identity = ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid"];
  await run("git", ["init", "--quiet", "-b", "main"], { cwd: repo });
  await run("git", ["add", "."], { cwd: repo });
  await run("git", [...identity, "commit", "--quiet", "-m", "base"], { cwd: repo });
  return repo;
}

test.describe("approval and run status (fixture mode)", () => {
  let root: string;

  test.beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "patchdesk-e2e-"));
  });

  test.afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /**
   * Runs the real worker. FIXTURE: its runner simulates a ticket that cannot
   * be reproduced, which needs no containers, model, or GitHub access.
   */
  test("approve a ticket once and watch its run finish without reloading", async ({
    page,
    baseURL,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/tickets/new");
    await page.getByLabel("Title").fill(`Completing a task fails with an error ${Date.now()}`);
    await page
      .getByLabel("Report", { exact: true })
      .fill("Steps: complete a task. Expected: it completes. Actual: an error is shown.");
    await page.getByRole("button", { name: "Create ticket" }).click();
    await expect(page).toHaveURL(/\/tickets\/[0-9a-f-]{36}$/);
    const ticketId = page.url().split("/").at(-1) ?? "";

    await expect(page.getByTestId("triage-category")).toHaveText("bug");
    await expect(page.getByTestId("no-runs")).toBeVisible();

    // An impatient double click must still create exactly one run.
    await page.getByTestId("approve-button").dblclick();
    await expect(page.getByTestId("run-state")).toHaveText("queued");
    await expect(page.getByTestId("ticket-status")).toHaveText("in investigation");
    await expect(page.getByTestId("approve-button")).toHaveCount(0);
    const response = await page.request.get(`/api/tickets/${ticketId}/runs`);
    const { runs } = (await response.json()) as { runs: unknown[] };
    expect(runs).toHaveLength(1);

    await run("uv", ["run", "python", "-m", "patchdesk_worker", "--once"], {
      cwd: path.resolve("worker"),
      timeout: 60_000,
      env: {
        ...process.env,
        PATCHDESK_API_URL: baseURL,
        PATCHDESK_WORKER_TOKEN: E2E_WORKER_TOKEN,
        PATCHDESK_WORKER_ID: "e2e-worker",
        PATCHDESK_RUNNER: "fixture",
        PATCHDESK_FIXTURE_BUG: "unreproducible",
        PATCHDESK_TARGET_REPO_PATH: await createTargetRepo(root),
        PATCHDESK_RUNS_DIR: path.join(root, "runs"),
        // Never publish from a test, whatever the developer's .env contains.
        PATCHDESK_GITHUB_TOKEN: "",
        PATCHDESK_GITHUB_REPO: "",
      },
    });

    // No reload: the panel polls for the new state.
    await expect(page.getByTestId("run-state")).toHaveText("needs information");
    await expect(page.getByTestId("run-fixture-badge")).toBeVisible();
    await expect(page.getByTestId("run-summary")).toContainText("Fixture runner");
    await expect(page.getByTestId("run-steps")).toContainText("not_run");

    // The unresolved ticket comes back to the developer for a new decision.
    await page.reload();
    await expect(page.getByTestId("ticket-status")).toHaveText("triaged");
    await expect(page.getByTestId("run-state")).toHaveText("needs information");
  });
});
