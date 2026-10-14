# Acceptance Criteria

Each criterion is checkable by a named test, command, or saved artifact. A criterion counts as met only when that check has been run and the result recorded in `docs/ENGINEERING_LOG.md`. Until then it stays `planned`, never inferred.

**Status values:** `planned` (not started), `in_progress`, `met` (verified, with evidence linked), `blocked` (reason given).

Every milestone also requires: `pnpm lint && pnpm typecheck && pnpm test` pass; `uv run pytest` passes for worker changes; `pnpm e2e` passes for UI flow changes.

---

## M1 — Plan

| ID     | Criterion                                                               | Verification          | Status |
| ------ | ----------------------------------------------------------------------- | --------------------- | ------ |
| AC-1.1 | Repository inspected; assumptions and environment findings written down | `docs/PLAN.md` exists | met    |
| AC-1.2 | Acceptance criteria written for all milestones                          | This file             | met    |
| AC-1.3 | Short plan with ordered milestones and open decisions                   | `docs/PLAN.md`        | met    |

## M2 — Tickets end to end

| ID     | Criterion                                                                                                                                      | Verification                                                                             | Status                                   |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------- |
| AC-2.1 | `docker compose up -d db` starts PostgreSQL with the pgvector extension available                                                              | `SELECT extversion FROM pg_extension WHERE extname='vector'` returns a row after migrate | met (2026-10-14)                         |
| AC-2.2 | `pnpm db:migrate` applies cleanly to an empty database; `pnpm db:seed` is idempotent (running it twice gives the same row counts)              | Integration test + manual run logged                                                     | met (2026-10-14)                         |
| AC-2.3 | `POST /api/tickets` validates the body with a Zod schema from `packages/shared`; invalid input returns 400 with `{ error: { code, message } }` | Vitest route-handler tests (valid, missing fields, oversize text)                        | met (2026-10-14)                         |
| AC-2.4 | Created tickets persist in PostgreSQL and appear in the inbox (newest first) and on the detail page after a full reload                        | Playwright `create-and-reload` test                                                      | met (2026-10-14)                         |
| AC-2.5 | Ticket status changes go through one service function that rejects illegal transitions                                                         | Vitest tests covering the full transition matrix (every legal and illegal pair)          | met (2026-10-14)                         |
| AC-2.6 | The fixture triage adapter is named as a fixture in code and shows a visible `fixture` badge in the UI wherever its output appears             | Unit test on adapter metadata + Playwright assertion on the badge                        | met (2026-10-14)                         |
| AC-2.7 | Every endpoint enforces authentication and the role check: anonymous → 401, `viewer` on a write → 403                                          | Vitest tests per endpoint                                                                | met (2026-10-14)                         |
| AC-2.8 | Anonymous fixture mode works only when `PATCHDESK_FIXTURE_MODE=true`, shows a persistent banner, and is refused when `NODE_ENV=production`     | Unit test on the guard + Playwright banner assertion                                     | met (2026-10-14)                         |
| AC-2.9 | Real GitHub sign-in through Auth.js works with a configured OAuth app                                                                          | Manual sign-in logged; stays `blocked` until credentials exist                           | blocked: no GitHub OAuth app credentials |

## M3 — Real triage and retrieval

| ID      | Criterion                                                                                                                                                                                                                                 | Verification                                                                   | Status                                                                                                                                               |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| AC-3.1  | Claude API triage returns category, severity, summary, acceptance criteria, missing information, evidence source IDs, and confidence, validated with Zod before storage                                                                   | Vitest with a mocked client (marked mock)                                      | met (2026-10-14)                                                                                                                                     |
| AC-3.2  | Invalid model output is retried once, then recorded as a triage failure; partial output is never stored                                                                                                                                   | Vitest: valid / invalid-then-valid / invalid-twice cases                       | met (2026-10-14)                                                                                                                                     |
| AC-3.3  | When evidence is insufficient, triage says so explicitly (the missing-information list is non-empty and confidence is low), not a guessed root cause                                                                                      | Eval cases tagged `underspecified`                                             | in_progress: enforced by validation (no evidence requires insufficientEvidence=true); real model behavior not measured, blocked on ANTHROPIC_API_KEY |
| AC-3.4  | A real Claude API triage call succeeds end to end                                                                                                                                                                                         | Manual run logged with model ID; `blocked` without `ANTHROPIC_API_KEY`         | blocked: no ANTHROPIC_API_KEY or ant profile on this machine                                                                                         |
| AC-3.5  | Docs and resolved tickets are chunked and embedded through `lib/embeddings`; each chunk stores the embedding model name and dimensions                                                                                                    | Integration test on ingestion                                                  | met (2026-10-14)                                                                                                                                     |
| AC-3.6  | `keyword` (tsvector) and `semantic` (pgvector) retrievers share one interface and return stable source IDs, excerpts, and scores                                                                                                          | Vitest on both retrievers against a seeded test DB                             | met (2026-10-14)                                                                                                                                     |
| AC-3.7  | Vector and keyword queries are parameterized; a query containing SQL metacharacters is treated as data                                                                                                                                    | Vitest with an injection-style query string                                    | met (2026-10-14)                                                                                                                                     |
| AC-3.8  | Eval dataset of 40–60 labeled tickets split into `dev` and `heldout`, synthetic cases labeled, including duplicates, unclear reports, feature requests, unsupported claims, and no-match tickets                                          | Dataset schema validation test                                                 | met (2026-10-14)                                                                                                                                     |
| AC-3.9  | No eval ticket text, ID, or label is present in the retrieval corpus                                                                                                                                                                      | Automated leakage check in the eval command (fails the run if a leak is found) | met (2026-10-14)                                                                                                                                     |
| AC-3.10 | Baseline dev eval report saved: triage accuracy, per-category errors, Recall@5 keyword vs. semantic (labeled-source cases separate from no-match cases), clarification rate, with dataset size, split, config, model IDs, and limitations | `evals/reports/<date>-dev-baseline.md`                                         | met (2026-10-14) for retrieval and fixture triage; Claude triage section is not_run (no credentials)                                                 |

## M4 — MCP and skill

| ID     | Criterion                                                                                                                                                           | Verification                                                                       | Status                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| AC-4.1 | MCP server built on the official TypeScript SDK exposes exactly `get_ticket`, `search_resolved_tickets`, and `get_run_results`, all read-only                       | Vitest asserting the tool list and the absence of write, SQL, file, or shell tools | met (2026-10-14)                                                                                   |
| AC-4.2 | Tool arguments are validated with Zod; `limit` is capped; results are scoped to the configured project and served through authorized services                       | Vitest on argument validation and scoping                                          | met (2026-10-14)                                                                                   |
| AC-4.3 | A real Claude Code session calls at least one PatchDesk MCP tool                                                                                                    | Redacted trace in `docs/MCP_SETUP.md`                                              | met (2026-10-14): see docs/MCP_SETUP.md                                                            |
| AC-4.4 | The `resolve-ticket` skill uses the current documented skill format, with repeatable steps in `scripts/`                                                            | Skill loads in Claude Code; scripts have their own tests                           | met (2026-10-14): loads in Claude Code; run-check.ts has 13 tests                                  |
| AC-4.5 | `bug-investigator` is configured read-only; `patch-reviewer` produces structured, evidence-cited reviews                                                            | Agent definitions + one recorded invocation of each                                | in_progress: both load and are read-only by config; recorded invocations need the target repo (M5) |
| AC-4.6 | `docs/ARCHITECTURE.md` states which skills and subagents run in the dev workflow, the patch workflow, or both, and exactly what data is sent to each model provider | Doc review                                                                         | met (2026-10-14)                                                                                   |

## M5 — Demo target

| ID     | Criterion                                                                                                                             | Verification                                                | Status  |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------- |
| AC-5.1 | A separate `patchdesk-demo-target` repository contains a small task-management app with a passing baseline test suite                 | CI run on the target repo                                   | planned |
| AC-5.2 | It contains 5–8 seeded bugs, each documented with reproduction steps and expected vs. actual behavior, none covered by existing tests | Each bug reproduced by a documented command, results logged | planned |
| AC-5.3 | Reference fixes and answer keys live outside the target repository (in PatchDesk `evals/`), so the agent cannot read them             | Repo inspection + leakage check                             | planned |
| AC-5.4 | The target's location is configured through an environment variable; no hardcoded path anywhere in PatchDesk                          | Grep check in CI                                            | planned |

## M6 — Agent pipeline

| ID      | Criterion                                                                                                                                                                                                           | Verification                                                              | Status  |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------- |
| AC-6.1  | The approval endpoint requires `Idempotency-Key`; concurrent duplicate requests create exactly one approval and one run, enforced by a unique constraint                                                            | Integration test that fires N parallel requests                           | planned |
| AC-6.2  | Jobs are claimed atomically (`FOR UPDATE SKIP LOCKED`); two workers never claim the same job                                                                                                                        | Integration test with concurrent claimers                                 | planned |
| AC-6.3  | Claimed jobs hold a heartbeat lease; an expired lease returns the job to `queued`                                                                                                                                   | Integration test with a simulated worker crash                            | planned |
| AC-6.4  | The worker reports only through `/api/internal/*` with a worker token and can make only its allowed transitions                                                                                                     | Vitest: wrong token → 401, disallowed transition → 409                    | planned |
| AC-6.5  | Each run executes in a disposable container with CPU, memory, and wall-clock limits and restricted network; the agent environment contains no GitHub publishing token or production credentials                     | pytest asserting the container config and the agent environment allowlist | planned |
| AC-6.6  | A seeded bug yields a regression test that fails before the patch and passes after, both runs captured verbatim                                                                                                     | Stored artifacts for one real run                                         | planned |
| AC-6.7  | Test results are parsed, not inferred: crashed, skipped, or missing output is `not_run`                                                                                                                             | pytest on parser fixtures (pass, fail, crash, empty, timeout)             | planned |
| AC-6.8  | Any failed or `not_run` check blocks the PR path and the run ends in `failed` or `review_required`                                                                                                                  | pytest + integration test                                                 | planned |
| AC-6.9  | The `patch-reviewer` output is stored on the run; latency and cost of each subagent are recorded                                                                                                                    | Run record inspection                                                     | planned |
| AC-6.10 | A qualifying run opens a real **draft** PR on the demo repo from a `patchdesk/*` branch, with ticket reference, reproduction steps, changes, and actual test results; no merge call exists anywhere in the codebase | Real PR link logged + grep check for merge endpoints in CI                | planned |
| AC-6.11 | Retrying a run does not create a duplicate branch, PR, or artifacts                                                                                                                                                 | pytest with a mocked GitHub client (marked mock) + one real retry         | planned |
| AC-6.12 | An unreproducible ticket ends in `needs_information` or `failed`, with the attempts recorded                                                                                                                        | Seeded "unreproducible" case run end to end                               | planned |
| AC-6.13 | Every run stores timestamps, model IDs, target commit SHA, context recipe version, retrieved source IDs, errors, and token usage and cost when available                                                            | Integration test on run record shape                                      | planned |
| AC-6.14 | Ticket text in a run cannot widen tool permissions (prompt-injection case)                                                                                                                                          | Seeded injection ticket; tool config unchanged and logged                 | planned |
| AC-6.15 | Playwright: create ticket → view triage → approve → run status updates in the dashboard                                                                                                                             | `pnpm e2e` main-workflow test                                             | planned |

## M7 — Hardening

| ID     | Criterion                                                                                                           | Verification                                                 | Status  |
| ------ | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------- |
| AC-7.1 | Held-out eval run once, after dev-split tuning is frozen; report saved                                              | `evals/reports/<date>-heldout.md`                            | planned |
| AC-7.2 | Comparisons on the same cases and settings: ticket-only vs. assembled context; with and without skill and reviewer  | Saved comparison report noting run count and limitations     | planned |
| AC-7.3 | GitHub Actions `ci.yml` runs lint, typecheck, Vitest, pytest, and a migration check; `evals.yml` runs the dev evals | Green CI run linked                                          | planned |
| AC-7.4 | `docs/DEPLOYMENT.md` documents Cloud Run + Cloud SQL and states clearly that it is not a live deployment            | Doc review                                                   | planned |
| AC-7.5 | No secrets in the repository; `.env.example` lists every variable                                                   | Secret scan in CI + diff of env usage against `.env.example` | planned |

---

## Version 1 completion checklist (CLAUDE.md §19)

| Requirement                                                   | Covered by      |
| ------------------------------------------------------------- | --------------- |
| Persisted tickets across reloads                              | AC-2.4          |
| Validated triage                                              | AC-3.1, AC-3.2  |
| A real MCP invocation                                         | AC-4.3          |
| Exactly-once approval                                         | AC-6.1          |
| Failing-then-passing regression check in an isolated checkout | AC-6.5, AC-6.6  |
| Failed checks block the PR path                               | AC-6.8          |
| A real draft PR with no merge                                 | AC-6.10         |
| An explicit unresolved path                                   | AC-6.12         |
| A saved eval report                                           | AC-3.10, AC-7.1 |
| Playwright test of the main workflow                          | AC-6.15         |
