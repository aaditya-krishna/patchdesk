# PatchDesk — Plan

_Written 2026-10-14 at Milestone 1. Updated at each milestone boundary._

## 1. Starting state

- The repository contained only `CLAUDE.md`. Nothing is implemented, and it was not a Git repository.
- `CLAUDE.md` is the complete brief (confirmed by the project owner). `docs/PROJECT_BRIEF.md` points back to it.

## 2. Environment findings (checked 2026-10-14)

| Tool             | Found                    | Note                                                                                                                |
| ---------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| git              | 2.51.0                   | OK                                                                                                                  |
| Node.js          | 24.11.1                  | OK (LTS line)                                                                                                       |
| pnpm             | 10.32.1                  | OK                                                                                                                  |
| Docker / Compose | 29.8.1 / v5.5.1          | **Daemon not running**: Docker Desktop must be started before M2 can run the database                               |
| Python           | 3.14.0 (`py` / `python`) | Meets 3.12+                                                                                                         |
| uv               | **not installed**        | Needed for the worker (M6); install before then                                                                     |
| gh CLI           | not installed            | Optional. PatchDesk uses the GitHub REST API directly, but `gh` makes creating the demo repo and checking CI easier |
| psql             | not installed            | Not required; use `docker compose exec db psql`                                                                     |

### Package versions on npm (checked 2026-10-14; re-check at install time)

| Package                   | `latest` tag                                                              | Decision                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| next                      | 16.4.0                                                                    | Use                                                                                                            |
| react                     | 19.3.0                                                                    | Use                                                                                                            |
| typescript                | 7.0.2 (native compiler)                                                   | Use 7.x only if Next.js and typescript-eslint support it at install time; otherwise pin 6.0.x. To verify in M2 |
| prisma / @prisma/client   | `latest` points to **8.0.0-rc.22** (a release candidate); `prev` = 7.10.0 | **Pin 7.10.0 explicitly.** A bare `pnpm add prisma` would install the RC                                       |
| zod                       | 4.6.7                                                                     | Use                                                                                                            |
| tailwindcss               | 4.3.3                                                                     | Use                                                                                                            |
| next-auth (Auth.js)       | v4 4.24.15 stable; v5 is `5.0.0-beta.32`                                  | Open decision D2                                                                                               |
| @modelcontextprotocol/sdk | 1.32.1                                                                    | Use (M4)                                                                                                       |
| @anthropic-ai/sdk         | 0.133.0                                                                   | Use (M3)                                                                                                       |
| vitest                    | 5.0.4                                                                     | Use                                                                                                            |
| @playwright/test          | 1.64.0                                                                    | Use                                                                                                            |

## 3. Assumptions

Each assumption is reversible unless marked otherwise.

1. **Monorepo:** pnpm workspace with `apps/web`, `mcp-server`, `packages/shared`; the worker is a uv project in `worker/`. Layout follows CLAUDE.md §5.
2. **The run is the job.** `AgentRun` carries the job columns (`state`, `leaseOwner`, `leaseExpiresAt`, `heartbeatAt`, `attempt`), so no separate `Job` table is needed. One approval maps to at most one run through a unique `AgentRun.approvalId`.
3. **Idempotency:** `Approval` has a unique constraint on `(ticketId, idempotencyKey)`. A repeated key returns the original approval and run (200), not an error.
4. **The worker has no database credentials.** Claiming (`FOR UPDATE SKIP LOCKED`), heartbeats, and completion all go through `/api/internal/*` endpoints. The database work happens in services, which keeps the rule "the worker never writes business tables" structural rather than a convention.
5. **MCP server → PatchDesk API:** the MCP server calls the REST API with a scoped, read-only service token rather than connecting to the database, so it goes through the same auth and services as the dashboard.
6. **Auth before credentials:** M2 implements the role check and fixture mode. Real GitHub OAuth sign-in (AC-2.9) stays `blocked` until an OAuth app exists, and the log will say so.
7. **Fixture triage adapter** (M2) returns deterministic, visibly labeled output from a local rule set. In M3 it stays available for tests and fixture mode only and is never used silently.
8. **Database image:** official `pgvector/pgvector` image on a current PostgreSQL major (tag verified at M2).
9. **Eval answer keys** live only in `evals/datasets/`. The retrieval corpus is seeded from separate files, and the eval command fails if it detects overlap.
10. **Demo target answer keys** (reference fixes) live in PatchDesk `evals/`, never in `patchdesk-demo-target`.
11. **Development OS is Windows; CI and containers are Linux.** Paths are handled with `node:path` / `pathlib`, and shell scripts used in CI are POSIX.

## 4. Open decisions (need the owner's call before the milestone that uses them)

| ID  | Decision                                                                                                                                                           | Needed by | Recommendation                                                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | **Embedding provider.** Claude has no embeddings API. The choice fixes the `vector(N)` column dimension, and changing it later means a migration plus re-embedding | M3        | Voyage AI (`voyage-3.5`-class, the provider Anthropic recommends), or a local model (e.g. via Ollama) to keep ticket text off a second provider. Local avoids a key and data egress but is slower. Either sits behind the adapter |
| D2  | **Auth.js v5 (beta) vs. NextAuth v4 (stable)**                                                                                                                     | M2        | v5. It is the version built for the App Router and what "Auth.js" refers to. Pin the exact beta and note the risk                                                                                                                 |
| D3  | **Sandbox network policy.** The agent needs to reach the Anthropic API and the PatchDesk MCP API, while target tests should have no network                        | M6        | Two containers per run: the agent container gets egress only through an allowlisting proxy; test commands run in a sibling container with `--network none`, sharing the checkout volume                                           |
| D4  | **Per-run budget** (wall-clock time, tokens, dollars)                                                                                                              | M6        | Start at 15 min / 200k tokens / about $3 per run, with a hard stop; tune on dev seeded bugs                                                                                                                                       |
| D5  | **GitHub setup for the demo repo:** a fine-grained token restricted to `patchdesk-demo-target`, contents + pull requests only                                      | M5–M6     | Owner creates the repo and token; the token lives only in the worker's trusted environment                                                                                                                                        |

## 5. Milestones

Each milestone ends with: the checks passing, an `ENGINEERING_LOG.md` entry, and a demonstration before the next one starts.

1. **M1 Plan.** This document and `ACCEPTANCE_CRITERIA.md`. ✅
2. **M2 Tickets end to end.** ✅ (2026-10-14; GitHub sign-in blocked on credentials)
   - Workspace scaffold: root `package.json`, `pnpm-workspace.yaml`, strict `tsconfig`, ESLint + Prettier, Vitest, Playwright.
   - `docker-compose.yml` (db only for now) and `.env.example`.
   - Prisma schema for `Ticket` (plus the enums for ticket status). The other entities are added in the milestones that use them, so each schema change is reviewed when it lands.
   - `packages/shared`: ticket Zod schemas and the error envelope.
   - `lib/services/tickets.ts`: create, list, get, and `transitionTicket()` with a transition table.
   - `lib/services/triage/fixture.ts`: the fixture adapter, clearly labeled.
   - `lib/auth`: session + role check helpers; the fixture-mode guard.
   - Route handlers: `GET/POST /api/tickets`, `GET /api/tickets/[id]`.
   - Pages: inbox, ticket detail, new-ticket form, fixture banner and badge.
   - Tests: transition matrix, schema validation, route handlers against a test database, Playwright create-and-reload.
3. **M3 Real triage and retrieval.** ✅ (2026-10-14; the real Claude call is blocked on credentials): Claude triage adapter, ingestion + chunking, the two retrievers, eval dataset, baseline dev report.
4. **M4 MCP and skill.** ✅ (2026-10-14; subagent invocations wait for the target repo): MCP server, real Claude Code trace, the `resolve-ticket` skill, the two subagents, `ARCHITECTURE.md`.
5. **M5 Demo target.** ✅ (2026-10-14; local only, not on GitHub yet): separate repo, seeded bugs, reproduction commands.
6. **M6 Agent pipeline:** approvals, job processing, sandboxed runner, verification parser, reviewer, draft PR.
7. **M7 Hardening:** held-out evals, comparisons, CI, deployment docs.

## 6. Risks

- **Prompt injection through tickets** (M3, M6): ticket text is wrapped and labeled as untrusted data in prompts, and tool permissions are fixed in config, never derived from model output. Covered by AC-6.14.
- **Windows + Docker sandboxing** (M6): container resource limits and network policies behave differently under Docker Desktop. M6 will be verified on Linux (CI or a Linux VM), and the log will record where verification happened.
- **Model cost during evals:** every eval report records token usage and cost. Dev runs use the smallest model that passes, and runs are not repeated without a reason.
- **Version churn** (TS 7, Prisma 8 RC, Auth.js beta): versions are pinned exactly in `package.json` and upgraded one at a time on their own branch.

## 7. Changes since M1

- Host port for the database is **5433**: a native PostgreSQL 18 service already uses 5432 on the development machine.
- Pinned versions actually installed: TypeScript 6.0.3, ESLint 9.39.5, Next.js 16.3.7, Prisma 7.10.0, Auth.js 5.0.0-beta.32 (D2 resolved: v5), Zod 4.6.5, Vitest 5.0.2, Playwright 1.63.0. A 14-day `minimumReleaseAge` applies to every install.
- D1 resolved (2026-10-14): local embeddings via transformers.js, `Xenova/all-MiniLM-L6-v2`, 384 dimensions.
- `pnpm dev`/`build`/`start` go through `apps/web/scripts/next-with-root-env.mjs`, so Next.js sees the root `.env`.
