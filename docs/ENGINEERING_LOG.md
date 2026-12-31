# Engineering Log

One entry per milestone: what was delegated to the coding agent, what was written manually, mistakes caught in review, and tradeoffs worth revisiting.

---

## 2026-10-14 — M1: Plan

**Delegated to Claude Code:** inspected the repository, checked the local toolchain and current npm package versions, and wrote `docs/PLAN.md`, `docs/ACCEPTANCE_CRITERIA.md`, `docs/PROJECT_BRIEF.md` (a pointer to `CLAUDE.md`), and `.gitignore`.

**Written manually:** `CLAUDE.md` (the project brief and conventions).

**Verification:** documentation only; there is no code, so no lint, typecheck, or tests were run. Environment checks run: `git`, `node`, `pnpm`, `docker`, `python`, `uv`, `gh` versions; `docker info` (daemon not running); `npm view` for each planned package.

**Findings:**

- Docker Desktop is installed but not running, which blocks the database in M2.
- `uv` is not installed, which blocks the worker in M6.
- npm's `latest` tag for `prisma` points to a release candidate (8.0.0-rc.22), so 7.10.0 must be pinned explicitly.
- TypeScript `latest` is 7.0.2; tooling compatibility gets checked before adopting it.

**Mistakes caught:** none yet.

**Tradeoffs to revisit:**

- `AgentRun` doubles as the job row (PLAN.md §3.2). Revisit if non-run jobs (for example scheduled ingestion) appear.
- The worker reaches the database only through internal endpoints (PLAN.md §3.4). That adds an HTTP hop per heartbeat, which is acceptable at version 1 scale.

**Follow-ups:** open decisions D1–D5 in `docs/PLAN.md` §4.

---

## 2026-10-14 — M2: Tickets end to end

**Delegated to Claude Code:** workspace scaffold (pnpm workspace, strict TS, ESLint flat config, Prettier, Vitest, Playwright), Docker Compose database, Prisma schema and first migration, `packages/shared` Zod schemas, ticket services and the transition table, the fixture triage adapter, the auth/role guard and fixture mode, route handlers, dashboard pages, seed, and all tests.

**Written manually:** nothing in this milestone.

**Verification (actual results):**

- `pnpm lint`: ESLint clean on 46 files, Prettier clean. Rules confirmed active by linting a throwaway probe file with `any`, a default export, a floating promise, and a missing return type (5 errors, as expected).
- `pnpm typecheck`: passes (root, `packages/shared`, `apps/web`).
- `pnpm test`: 87 passed (shared 7; web 80 across 4 unit and 2 integration files). Integration tests ran against `patchdesk_test`; confirmed afterwards that its migration table exists and the dev database still held exactly its 3 seeded tickets.
- `pnpm e2e`: 2 passed (create → detail → reload → inbox → reload; invalid ticket shows errors and is not saved).
- `pnpm db:seed` run twice: 3 tickets both times (idempotent).
- `pnpm build` with fixture mode off: succeeds. With `PATCHDESK_FIXTURE_MODE=true`: the build fails with `FixtureModeError`, as intended.
- pgvector 0.8.7 present in all three databases.
- **Not verified:** real GitHub sign-in (AC-2.9). No OAuth app credentials exist, so the Auth.js path has only been compiled, not exercised.

**Mistakes caught (by running checks, before commit):**

1. Prisma connected to a **native PostgreSQL 18 Windows service already on port 5432** instead of the container, which showed up as an auth failure. The container now maps to host port 5433, and the native service was left untouched.
2. The first concurrency test raced `new→triaged` against `new→closed`. Both can legally succeed in sequence (`triaged→closed` is legal), so the test was flaky by design. It now races two identical transitions.
3. Playwright starts `webServer` **before** `globalSetup`, so the app hit an unmigrated e2e database. Database prep now runs as the first step of the webServer command.
4. The e2e database guard compared against `DATABASE_URL`, which is intentionally the e2e URL inside the web server process. It now compares against the dev URL read from `.env`.
5. Two e2e selectors were ambiguous: "Report" also matched "Reporter", and Next's route announcer also has `role="alert"`.
6. The "saves nothing" e2e test did not check that nothing was saved. Added an API assertion.
7. pnpm's error message "Command tsx not found" hid the real failure (`DATABASE_URL` unset because the seed ran from `apps/web`). The seed now runs from the repo root.

**Decisions and tradeoffs:**

- **TypeScript 6.0.3, not 7.0:** `typescript-eslint` 8.71 declares `typescript <6.1.0`.
- **ESLint 9.39.5** (marked deprecated upstream): the plugins bundled by `eslint-config-next` 16.3.7 declare ESLint ≤ 9.
- **Next.js 16.3.7**, not 16.4.0: the 14-day `minimumReleaseAge` guard in `pnpm-workspace.yaml` rejected newer versions (it also caught Prettier 3.9.10, published 3 days earlier).
- Triage results are stored as validated JSON on `Ticket` (plus adapter, model, timestamp, and error columns) rather than in a separate table. Revisit if triage history per ticket is needed.
- `getTriageAdapter()` returns `null` when `PATCHDESK_TRIAGE_ADAPTER` is unset, so there is no silent fixture fallback. `claude` throws until M3.
- Roles come from env allowlists and are re-evaluated on every request (JWT sessions, no user table).

**Follow-ups:**

- The statically prerendered `/` and `/_not-found` bake "Not signed in" into the header. This is cosmetic; it could move the actor display into a dynamic segment.
- A root `pnpm build` fails while the local `.env` has fixture mode on. This is intentional; documented in the README.

---

## 2026-10-14 — M3: Real triage and retrieval

**Owner decisions:** local embeddings (D1: transformers.js, `Xenova/all-MiniLM-L6-v2`, 384 dimensions). For the Anthropic key, the owner deferred to "best and feasible": build and test with labeled mocks, and leave real triage marked blocked.

**Delegated to Claude Code:** knowledge/eval schema and migration, the synthetic corpus (11 docs, 16 resolved tickets), the chunker, ingestion, the embedding adapter (local + labeled fixture), parameterized pgvector and full-text SQL, both retrievers, the Claude triage adapter and prompt, evidence-aware validation, the 48-case eval dataset, the eval runner and metrics, the cited-evidence UI, and all tests.

**Written manually:** nothing.

**Verification (actual results):**

- `pnpm lint`, `pnpm typecheck`: pass (now including the `evals` package).
- `pnpm test`: 136 passed (shared 7, evals 9, web 120 across 10 files). Integration tests ran against `patchdesk_test`, including real pgvector and `tsvector` queries and an SQL-metacharacter query.
- `pnpm e2e`: 2 passed. The e2e web server now also ingests the corpus with the real local model.
- `pnpm build` (fixture mode off): passes.
- `pnpm db:seed` / `pnpm knowledge:ingest`: 27 documents, 107 chunks, 107 embedded with `Xenova/all-MiniLM-L6-v2`; second run: 27 unchanged, 0 embedded.
- **Live dev server check:** `pnpm --filter web dev`, then `POST /api/tickets`. The server log shows `retriever=semantic sources=doc/filters-and-views,resolved/RT-113,resolved/RT-103,...`. The test ticket was deleted from the dev database afterwards.
- `pnpm evals --split dev --triage fixture --label baseline-fixture`: report saved at `evals/reports/2026-10-14-dev-baseline-fixture.md`. Retrieval Recall@5: keyword 100.0%, semantic 97.2% (24 labeled cases); every no-match case returned results from both retrievers. Fixture triage category accuracy: 36.7% (11/30). This is a rules floor, not a model.
- `pnpm evals --split dev --triage claude`: triage recorded as **not_run** with the authentication error from the SDK (report `2026-10-14-dev-claude-attempt.md`). No credentials exist: `ANTHROPIC_API_KEY` is unset and the `ant` CLI is not installed.
- **Not verified:** any real Claude API call (AC-3.4). The structured-output request shape (beta Messages, `output_config.format` via `betaZodOutputFormat`, `fallbacks: "default"`) compiles against SDK 0.129.0 types but has never been sent to the API.

**Mistakes caught:**

1. **A bug from M2:** `pnpm dev` never loaded the root `.env`. `loadEnvConfig()` in `next.config.ts` does not reach the Next.js 16 server runtime, so every DB call returned 500 `DATABASE_URL is not set`. Playwright hid it by passing `DATABASE_URL` directly. It was caught by checking a live dev server instead of trusting a green e2e run. A first fix (`node --env-file-if-exists`) failed because Next.js forwards that flag through `NODE_OPTIONS`, where Node rejects it. Final fix: `scripts/next-with-root-env.mjs` loads `.env` (without overriding) and spawns Next.js. The regression guard (`tests/unit/launcher.test.ts`) is a static wiring check; the runtime behavior was verified manually as above. The M2 README instructions were wrong until this fix.
2. The Bash tool corrupts heredocs containing apostrophes (it hit three times). Generated content now goes through files.
3. A garbled duplicate first entry in the eval generator script was caught before running.

**Decisions and tradeoffs:**

- Default triage model is `claude-opus-5-5` at effort `medium` (configurable through `PATCHDESK_TRIAGE_MODEL` / `PATCHDESK_TRIAGE_EFFORT`), with server-side refusal fallback enabled. A cheaper model may be enough for classification; that is a decision for the owner, best made by measurement.
- The schema sent to the model has types and enums only; `TriageResultSchema` enforces limits afterwards. This avoids depending on which JSON Schema keywords structured outputs accept, which cannot be checked without a key.
- New validation rules: cited source IDs must be among the retrieved sources, and a result with no evidence must report insufficient evidence. Violations count as invalid output (retried once).
- Keyword retrieval ORs lexemes (`plainto_tsquery` with `&` replaced by `|`). ANDing all of a ticket's words almost never matches.
- No vector index (HNSW): an exact scan over 107 chunks is fast and exact. Add an index when the corpus grows.
- Ticket text and excerpts are XML-escaped inside `<ticket>`/`<evidence>` tags, so they cannot close or forge the tags.

**Follow-ups and suggestions:**

- **Store the triage context on the ticket** (retrieved source IDs, retriever, prompt version, token usage). This needs new columns on the existing `Ticket` table, so per CLAUDE.md §18 it needs owner approval. Today only the cited IDs persist, plus a log line.
- **Both retrievers return results for every no-match case.** A score threshold (or letting the model ignore weak evidence) needs a real Claude run to evaluate.
- The fixture scored 36.7%, which shows its keyword rules are weak (8 of 11 bugs became `unclear`). This is not worth tuning, since it is only a stand-in.

---

## 2026-10-14 — M4: MCP server and skill

**Delegated to Claude Code:** the MCP server (`mcp-server/`), the read-only service-token identity, `GET /api/resolved-tickets`, the kind filter in retrieval SQL, `.mcp.json`, the `resolve-ticket` skill and its `run-check.ts` script, both subagents, `HandoffSchema`, `docs/MCP_SETUP.md`, the skills section of `docs/ARCHITECTURE.md`, and all tests.

**Written manually:** nothing.

**Security boundary added (flag for owner review):** a bearer-token path in `getActor()`. `PATCHDESK_MCP_TOKEN` maps to a fixed `mcp-service` actor with the **viewer** role. Any request that presents a bearer token resolves only to that identity (a wrong token gives 401, never fixture or session access). The comparison is constant-time, and the token must be at least 32 characters. CLAUDE.md §7 and §12 call for MCP access "via authenticated API", and this is the narrowest form of it. Because it is still a new auth path, it is flagged here rather than assumed approved.

**Verification (actual results):**

- `pnpm lint`, `pnpm typecheck` (5 packages), `pnpm test`: 169 passed (shared 7, evals 9, mcp-server 9, web 144 across 13 files). `pnpm e2e`: 2 passed.
- MCP tool tests use the SDK's in-memory transport with a labeled mock API: exactly three tools, all `readOnlyHint`; argument validation runs before any API call; `limit` is capped at 10; `get_run_results` honestly reports that runs do not exist.
- `run-check.ts`: 13 tests, including real subprocesses. Exit 0 with no report gives `not_run`; a missing command gives `not_run`; a stale report from an earlier run is deleted first and never reused.
- Live dev server with the token: `GET /api/resolved-tickets` 200; wrong token 401; `POST /api/tickets` with the service token 403.
- **Real Claude Code session** (`claude -p`, Claude Code 2.1.287, model `claude-opus-5-5`, built-in tools disabled): called `get_ticket` and then `search_resolved_tickets`, and answered only from tool output. 3 turns, 13.1 s, $0.139. A redacted trace is in `docs/MCP_SETUP.md`; the token does not appear in the raw trace (checked with grep).
- A second session ($0.089) confirmed Claude Code loads `resolve-ticket`, `bug-investigator`, and `patch-reviewer`, with the `patchdesk` server connected.
- **Not yet done:** a recorded invocation of each subagent and an end-to-end skill run. Both need the target repository (M5).

**Mistakes caught:**

1. **Invalid YAML in the skill frontmatter.** `when_to_use: "a", "b"` is not valid YAML. Per the Claude Code docs, a skill whose frontmatter fails to parse still loads, but with no fields set, so the description and `allowed-tools` would have been silently dropped. The load check passed anyway, because the name falls back to the directory name. Caught by rereading the file after the load check. The value is now a single quoted string, and all three frontmatter blocks were parsed with js-yaml: they parse, and the skill description has 307 characters. No committed test parses YAML yet (see follow-ups).
2. Lint failed on `run-check.ts`: it was outside every tsconfig project. It is now included by the root `tsconfig.json`.

**Decisions and tradeoffs:**

- `.mcp.json` runs `node <repo>/node_modules/tsx/dist/cli.mjs`, not `pnpm`/`npx`, so the stdio server starts without the Windows `.cmd` shims. The server reads the token from the root `.env`, so `.mcp.json` contains no secrets.
- `run-check.ts` is TypeScript that Node 24 runs directly (type stripping), so it needs no build step or dependencies inside the target repository. It is also imported by the PatchDesk tests.
- Subagents use `model: inherit`. Their extra latency and cost get measured in M6/M7 before deciding whether a cheaper model is enough.
- `get_run_results` is registered now (returning an honest "not implemented") so the tool surface does not change in M6. Changing the surface would need approval.

**Follow-ups and suggestions:**

- Add the `yaml` package as a dev dependency so a test can parse every `.claude/**` frontmatter block. That needs owner approval (new dependency).
- When the worker exists, give it its own token, distinct from the developer's MCP token, so the two can be revoked separately.

---

## 2026-10-14 — M5: Demo target

**Delegated to Claude Code:** the separate `patchdesk-demo-target` repository (Taskboard: store, board views, filters, dates, recurrence, CSV, pagination, a `node:http` API, 22 tests, README spec, CLAUDE.md, CI workflow), six seeded bugs, and on the PatchDesk side the answer key (`evals/seeded-bugs/`: manifest, reproduction tests, reference fix patches, verifier) plus a no-hardcoded-path test.

**Written manually:** nothing.

**Where it lives:** a sibling directory with its own Git history (2 commits on `main`). Its location reaches PatchDesk only through `PATCHDESK_TARGET_REPO_PATH`. It is **not on GitHub yet**: there is no `gh` CLI and no GitHub token on this machine. Creating the remote repository is an owner action (D5).

**Verification (actual results):**

- Target repo: `pnpm test` 22 passed, and `pnpm typecheck` exits 0, on `main`.
- `pnpm seeded-bugs:verify`: in a fresh clone per bug, all six bugs gave regression-before `failed`, regression-after `passed`, full-suite `passed`, and typecheck `passed`. The baseline suite on untouched `main` was `passed` (22 tests). Report: `evals/reports/2026-10-14-seeded-bugs.md`. Each check came from `run-check.ts` with `--expect-test`, so "failed" means the named regression test ran and its assertion failed, not that the file failed to load.
- PatchDesk: lint, typecheck, and tests pass (171 tests), including the new checks that no file contains an absolute path to the target and that the corpus contains no answer-key text.
- **Not verified:** the target CI workflow (`.github/workflows/ci.yml`) has never run, because the repository is not on GitHub (AC-5.1).

**Mistakes caught:**

1. The evals package's Vitest picked up the answer-key reproduction tests, which import `../src/...` and only compile inside the target, so 6 files failed. Its config is now scoped to its own tests, and ESLint ignores `evals/seeded-bugs/repro/`.
2. The verifier first ran `pnpm` with `shell: true` (Windows `.cmd` shim), which Node flags as unsafe (DEP0190). It now runs pnpm's own JS entry point (`npm_execpath`) through Node, with no shell.

**Decisions and tradeoffs:**

- The seeded bugs are ordinary, plausible mistakes (position vs. id, UTC parsing of date-only strings, an off-by-one end index, exact string match, `setUTCMonth` overflow, missing CSV quoting). Each one contradicts one sentence of the target README, so "correct" is defined by a spec the agent can read, not by the answer key.
- The answer key (reproduction tests and fixes) stays in PatchDesk. The target README says the app has known bugs but not where.
- B1 has two symptoms (complete and assign) with one root cause; B1 eval tickets cover both.
- Known gap: the corpus doc `doc/recurring-tasks` describes anchor-preserving monthly recurrence (Jan 31 → Feb 28 → Mar 31), while the target README and the B5 fix only clamp. This is documented in the answer key. Changing the corpus would invalidate the M3 baseline, so it was left as is.

**Follow-ups:**

- Owner: create `patchdesk-demo-target` on GitHub and push it, so its CI runs (closes AC-5.1). M6 also needs it for draft PRs.

---

## 2026-12-28 — M6: Agent pipeline (in progress)

**Status:** the whole path is built and runs end to end with stand-ins. It has **never** run with a real Claude model or a real GitHub repository, so M6 is not complete. 8 of 15 criteria are met; see `docs/ACCEPTANCE_CRITERIA.md`.

**Delegated to Claude Code:** approvals and run leasing, the internal worker API, the run panel, the `get_run_results` tool, the Python worker (job loop, checkouts, sandbox, verification, draft PRs), the Claude Code runner with its gateway, and all tests.

**Written manually:** nothing. The owner set the order of work and approved the runner's boundary and limits before it was built: the agent reaches only the Anthropic API and read-only PatchDesk tools, with 15 minutes, 200,000 tokens, and about $3 per run (D3, D4).

**Verification (actual results):**

| Check                                       | Result                                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Vitest                                      | 229 passed                                                                                                                |
| Worker tests on Windows                     | 133 passed, 4 skipped; with real containers, 135 passed, 2 skipped (a Linux-only test, and one that needs symlink rights) |
| Worker tests on Linux, with real containers | 137 passed. Run in a Linux container with its own Docker engine, not on a separate machine                                |
| Playwright                                  | 3 passed, including approval with the real worker and the **fixture** runner                                              |
| Live runs, **fixture** runner               | Seeded bugs B1–B6 ended in `review_required`; the unreproducible case in `needs_information`                              |
| Real Claude Code CLI, **mock** model        | A scripted fix passed verification; a run over its token budget failed                                                    |

- **Not verified:** a real model run, a real draft PR, a retry against real GitHub, the seeded prompt-injection ticket (AC-6.14), and real subagent latency and cost (AC-6.9).
- The fixture runner replays the answer key. Its results show that the pipeline works, and nothing about whether an agent can fix bugs.

**Mistakes caught:**

1. **The agent could reach the Linux host.** `docker network create --internal` still gives the host an address on that network, so the agent could call any host service listening on all interfaces. The first isolation test missed it, because it tried the host only by name. The network now uses the `isolated` gateway mode. Docker 26 ignores that option silently, so the worker requires version 28. With the option removed, the new test fails.
2. **Nothing worked on Linux at first.** Containers ran as user 1000, but the checkout belonged to the worker's user, so the dependency install failed. Docker Desktop hides this. Containers now run as the worker's user, and the worker refuses to run as root.
3. The reviewer's verdict was lost, because Claude Code runs subagents in the background by default. That is now turned off for runs.
4. The pinned CLI (2.1.346) has no price for `claude-opus-5-6`, so its cost limit would have been a guess. The default is `claude-opus-5-5`, and an unknown cost is recorded as unknown.
5. Old run directories could not be deleted on Windows. The first explanation (files briefly in use) was wrong, and so was the retry built on it. The causes were paths over 260 characters and symlinks created by Linux containers.
6. An end-to-end test still expected `triaged`. Bug tickets now move on to `awaiting_approval`.

**Decisions and tradeoffs:**

- The worker trusts nothing from the agent's checkout. It reads the change through its own copy of the Git data, then repeats every check in a clean clone without network access.
- Credentials and the token budget live in a gateway container, because the agent can run shell commands and could bypass a limit in its own container.
- The Claude runner is never replaced by the fixture runner. Without credentials, the worker refuses to start.
- **Known limits:** the regression test is written by the agent and could forge its own result. The reviewer's verdict also comes from inside the agent's container. The full suite, the stored diff, and human review cover both.

**Follow-ups:**

- Owner: add `ANTHROPIC_API_KEY`, then do the first real run on B3. Create the public `patchdesk-demo-target` repository and its token, then open the first real draft PR.
- `docs/ARCHITECTURE.md` still says "Status as of M4" at the top, and its skill and subagent table needs an update after the first real run.
- Finished run directories are never cleaned up.

---

## 2026-12-28 — M7: CI and deployment guide (in progress)

Started before M6 was complete, at the owner's request, because it needs no credentials. **CI has never run on GitHub**, and **nothing is deployed**.

**Delegated to Claude Code:** `ci.yml` (lint and typecheck, Vitest and migrations, worker, Playwright, secret scan and workflow lint), `evals.yml` (dev split only), a check that `.env.example` lists every variable, `docs/DEPLOYMENT.md`, and a production image for the dashboard.

**Written manually:** nothing. The owner approved moving the worker from Cloud Run to a VM in `CLAUDE.md`.

**Verification (actual results):**

- Every CI job's commands passed in local Linux containers. `gitleaks` found nothing in 30 commits, and `actionlint` passed. `pnpm db:check` passes normally and fails when the schema and migrations differ.
- The dashboard image ran locally in production mode with a database socket and no internet: access checks, both service tokens, and semantic search worked, and fixture mode was refused.
- The worker's service file and start command were checked in a Debian 13 container.
- **Not verified:** any workflow on GitHub, any `gcloud` command, real GitHub sign-in, held-out evals (AC-7.1), and comparisons (AC-7.2).

**Mistakes caught:**

1. The plan put the worker on Cloud Run, which does not support the privileged containers that a Docker engine needs. The guide uses a Compute Engine VM.
2. With `AUTH_TRUST_HOST`, which the Auth.js documentation recommends, the return from GitHub was handled as `https://localhost`. The deployment needs `AUTH_URL`.
3. An integration test downloaded an embedding model and timed out on a clean machine. Those tests now use keyword search.
4. A local rehearsal hung for over an hour, probably on a hidden Corepack download prompt. The prompt is off, and later rehearsals had time limits and visible logs.
5. **The deployment guide was committed with a failing test** (`71e5497`), because only lint and one test were run first. The test for hardcoded paths read the `s:/` in a `https://` link as a Windows drive. The pattern is fixed. The lesson: run the full suite for documentation changes too, because some tests read the documentation.

**Decisions and tradeoffs:**

- Third-party actions are pinned to commit hashes, and `ci.yml` uses no secrets, because pull requests run untrusted code.
- The evals workflow never runs the held-out split.

**Follow-ups:**

- Owner: create a GitHub repository for PatchDesk, so that CI runs (AC-7.3), and review the deployment guide (AC-7.4).
- The dashboard image is not built in CI.

---

## 2026-12-31 — M6 and M7: everything that needs no credentials

**Delegated to Claude Code:** the evaluation results screen and `/api/evals`, `pnpm evals:patch`, the worker's eval variants, a CI job that builds both images, recorded subagent runs, and documentation updates.

**Written manually:** nothing.

**Verification (actual results):**

- Lint and typecheck pass. Vitest: 236 passed. Worker: 142 passed, 4 skipped; the 2 real-container tests also pass (real Claude Code CLI, **mock** model).
- `pnpm evals:patch` with the **fixture** runner: 6 of 7 cases ended as expected in the first run and 7 of 7 after the fix below. Both reports are saved. They say nothing about a real agent.
- Both subagents ran in real Claude Code sessions ($0.49 in total), see `docs/SUBAGENT_RUNS.md` (AC-4.5).
- Both Docker images build locally, and `actionlint` passes.
- Playwright: 4 passed, including the new evals screen test.
- **Not verified:** real Claude triage, a real agent run, a real PR, the comparisons, held-out evals, CI on GitHub, and GitHub sign-in.

**Mistakes caught:**

1. The evaluation results screen and `/api/evals` are in the version 1 scope, but no acceptance criterion covered them, so nobody noticed they were missing. Added as AC-7.6.
2. The skill told the agent to run `npx vitest`, which cannot start on Windows without a shell. Every check would have been `not_run` for a developer on Windows. The worker's Linux containers hid this.
3. A dependency install failed because Windows had briefly locked a file. That install runs after the agent, so it could have wasted a paid run. It is now retried once, only for this error. The retry was needed once in the second eval run.
4. The `patch-reviewer` caught an "ANSWER KEY" comment left in the test file used for its recorded run.

**Decisions and tradeoffs:**

- Patch evals use dev-split tickets only and skip triage, so they measure the agent and not the triage adapter.
- An eval variant can only remove tools, and it can never open a PR.
- An unknown result counts as "not judged", never as a pass.

**Follow-ups:**

- The M6 note that run directories are never cleaned up is out of date: the worker deletes each one when its run ends. A crashed worker can still leave one behind.

---

## 2026-12-31 — M6: first real runs

**Delegated to Claude Code:** pushing both repositories, the first real triage and agent run, publishing the draft PR, and the startup check below.

**Done by the owner:** the API key, both GitHub repositories, the GitHub token, and the PatchDesk pull request.

**Verification (actual results):**

- Real triage (`claude-opus-5-5`) of the EV-003 ticket text: `bug`, high severity, 13.8 s. It cited `doc/api-pagination` and said that the root cause was not established.
- Real agent run `56bc3f2a` on seeded bug B3: 144 s, 17 turns, $0.50 by Claude Code's own estimate. The regression test failed before the patch and passed after it. The full suite (23 tests) and typecheck passed. `bug-investigator` took 15.8 s and `patch-reviewer` 16.3 s. No tool or request was denied.
- Draft PR: https://github.com/aaditya-krishna/patchdesk-demo-target/pull/1. Publishing again returned the same PR and created no second branch.
- The first CI runs passed in both repositories.
- This is one run on one easy bug. It does not show how often the agent succeeds.

**Mistakes caught:**

1. The worker could not open the PR itself, because the demo repository was renamed during the run and GitHub answered with a redirect. The run ended in `review_required` with the reason recorded. The draft PR was then opened with the worker's own publishing code from the run's stored patch, and the run was moved to `draft_pr_created` through `transitionRun`. **The worker has therefore not yet opened a real PR without help.**
2. The worker checked its GitHub settings only after the paid run. It now checks the token and the repository name before it claims a run.

**Follow-ups:**

- There is no command or button to publish a run that is waiting in `review_required`. It was done by hand here.
