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
