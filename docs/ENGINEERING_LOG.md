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
