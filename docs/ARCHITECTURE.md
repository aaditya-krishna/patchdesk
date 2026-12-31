# Architecture

Status as of 2026-12-31 (M6 and M7 in progress). Sections marked _planned_ describe design, not running code.

## Components

| Component                                             | Location                                                    | Status                                                                     |
| ----------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------- |
| Dashboard and REST API (Next.js 16 App Router)        | `apps/web`                                                  | working                                                                    |
| PostgreSQL 17 + pgvector 0.8.7 (Docker Compose)       | `docker-compose.yml`                                        | working                                                                    |
| Ticket services and lifecycle                         | `apps/web/lib/services/tickets.ts`                          | working                                                                    |
| Fixture triage adapter                                | `apps/web/lib/services/triage/fixture.ts`                   | fixture                                                                    |
| Claude triage adapter                                 | `apps/web/lib/llm/claude-triage.ts`                         | working in tests with mocks; **real API call unverified** (no credentials) |
| Knowledge ingestion and chunking                      | `apps/web/lib/knowledge`                                    | working                                                                    |
| Local embeddings (transformers.js)                    | `apps/web/lib/embeddings/local.ts`                          | working                                                                    |
| Fixture embeddings (tests only)                       | `apps/web/lib/embeddings/fixture.ts`                        | fixture                                                                    |
| Keyword (tsvector) and semantic (pgvector) retrievers | `apps/web/lib/services/retrieval.ts`                        | working                                                                    |
| Eval runner                                           | `evals/run_evals.ts`                                        | working; Claude triage not run yet                                         |
| Patch eval runner                                     | `evals/run_patch_evals.ts`                                  | working with the labeled fixture runner; no real model run yet             |
| Evaluation results (`/evals`, `/api/evals`)           | `apps/web/app/evals`, `apps/web/lib/services/evals.ts`      | working                                                                    |
| MCP server, skill, subagents                          | `mcp-server/`, `.claude/`                                   | see below                                                                  |
| Worker: job loop, sandbox, independent verification   | `worker/`                                                   | working with the labeled fixture runner                                    |
| Worker: draft PRs                                     | `worker/patchdesk_worker/github.py`                         | tested against a mock GitHub only; no real PR opened yet                   |
| Worker: Claude Code runner                            | `worker/patchdesk_worker/claude_runner.py`, `worker/agent/` | works with the real CLI and a mock model; no real model run yet            |

## Triage flow

1. `POST /api/tickets` validates the body (Zod), checks the role, and calls `createTicket`.
2. If `PATCHDESK_TRIAGE_ADAPTER` is set, the configured retriever (`PATCHDESK_RETRIEVER`) fetches the top 5 source documents for the ticket text.
3. The adapter receives the ticket and those excerpts. `runTriage` validates the output with `TriageResultSchema` and the evidence rules (cited IDs must have been provided; no evidence means `insufficientEvidence: true`). Invalid output is retried once, then recorded as `triageError`. A partial result is never stored.
4. A valid result is stored on the ticket, and the ticket moves `new → triaged` through `transitionTicket` in the same transaction.

## Data sent to model providers

| Destination           | When                                        | What is sent                                                                                                                                                                                                                 |
| --------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic API         | Only when `PATCHDESK_TRIAGE_ADAPTER=claude` | The system prompt; the ticket **title and full body**; up to 5 retrieved excerpts (each at most 600 characters) with their source IDs and titles. Not sent: the reporter field, the creator's login, ticket IDs, timestamps. |
| Hugging Face hub      | First use of local embeddings               | A model download request only. No ticket or corpus text.                                                                                                                                                                     |
| Local embedding model | Ingestion and semantic retrieval            | Corpus chunks and ticket text (up to 2,000 characters), processed in-process. Nothing leaves the machine.                                                                                                                    |

Ticket text may be sensitive. Before enabling the Claude adapter on real tickets, confirm that sending report text to Anthropic is acceptable for the team.

## Untrusted input

Ticket text, retrieved documents, and (later) logs are data. In the triage prompt they are XML-escaped inside `<ticket>` and `<evidence>` tags, and the system prompt says to ignore instructions inside them. Triage has no tools, so a successful injection could at most distort the classification, which the developer reviews. The eval set includes two prompt-injection tickets (EV-029, EV-048).

## Skills and subagents

| Piece                       | Location                             | Development workflow                                                                   | Patch workflow                                                        | Status                                                                 |
| --------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| PatchDesk MCP server        | `mcp-server/`, `.mcp.json`           | Yes: a developer's Claude Code session can read tickets and resolved history           | Yes: the worker's Claude Code run uses the same read-only tools       | working (real session traced in `docs/MCP_SETUP.md`)                   |
| `resolve-ticket` skill      | `.claude/skills/resolve-ticket/`     | Yes: a developer can run `/resolve-ticket <id>` in a checkout of the target repository | Yes: the worker invokes it non-interactively for an approved run (M6) | runs end to end in the worker with a mock model; no real model run yet |
| `bug-investigator` subagent | `.claude/agents/bug-investigator.md` | Yes, through the skill or on request                                                   | Yes, through the skill (step 1)                                       | working in a real session (`docs/SUBAGENT_RUNS.md`)                    |
| `patch-reviewer` subagent   | `.claude/agents/patch-reviewer.md`   | Optional, for reviewing a developer's own patch                                        | Required, through the skill (step 7)                                  | working in a real session (`docs/SUBAGENT_RUNS.md`)                    |

Both subagents are read-only by configuration (`tools` allowlists with no Write, Edit, or Bash; `disallowedTools` repeats that). The skill's only pre-approved command is its own check script.

The skill's repeatable step (running a check and classifying it as `passed`, `failed`, or `not_run` from a parsed JSON report) lives in `scripts/run-check.ts` and has unit and subprocess tests in `apps/web/tests/unit/skill-run-check.test.ts`. The handoff format the skill writes is `HandoffSchema` in `packages/shared/src/handoff.ts`. The worker validates it, then ignores its claims and re-runs the checks itself (see below).

The first recorded runs took 22 s (`bug-investigator`) and 31 s (`patch-reviewer`). `pnpm evals:patch --variants full,no-skill,no-reviewer` compares the same seeded bugs with and without the skill or the reviewer. It sets `PATCHDESK_AGENT_VARIANT`, which can only take tools away, and a run with a reduced variant can never open a PR. This comparison has not been run with a real model yet.

## Worker verification

For each run the worker (`worker/patchdesk_worker/pipeline.py`):

1. Clones the target at its current commit and lets the runner change that checkout.
2. Reads the change through a private copy of the Git metadata, because settings in the runner's own `.git/config` could execute commands on the host. It rejects files outside the run's editable paths.
3. Makes a second, clean clone that the runner never touched and installs the locked dependencies there.
4. Runs the named regression test without the patch (it must fail) and with it (it must pass), then the full suite and typecheck.

Checks run in containers with no network, a read-only checkout, resource limits, and no secrets. On Linux, containers run as the worker's own user so that they can write to the checkout, and the worker refuses to start as root. The install step has network access but no secrets. Any `failed` or `not_run` check ends the run in `failed`.

**Known limit:** the regression test is written by the runner and runs in the same process as the test reporter, so a deliberately malicious test could forge its own result. The full suite, the stored diff, and human review are the safeguards for that.

## Draft pull requests

`worker/patchdesk_worker/github.py` is the only code that uses the GitHub token. A run opens a draft PR only when every check above has the required outcome, the reviewer approved, and the runner is not a fixture. Otherwise a verified change waits in `review_required`.

- It pushes only to the run's own `patchdesk/run-<id>` branch, never with force, and refuses if the target commit is not already on GitHub.
- The same change always produces the same commit, so a retry reuses its branch and PR. If the branch holds different content or the PR was closed, it stops and reports that.
- The token goes to Git through the environment, not the command line or `.git/config`, and is removed from error messages.
- **Data sent to GitHub:** the ticket ID and title, the run ID, the agent's summary, reproduction steps and concerns, the changed files, and the check results. The ticket body is not sent, but the agent's text may quote it. Anyone who can read the demo repository can read all of this.

## Claude Code runner

Each run gets three things, all removed afterwards:

- **An isolated internal Docker network** with no route to the internet or the host, and no external name lookups. `--internal` alone is not enough: on Linux the host keeps an address on that network. The `isolated` gateway mode removes it. It needs Docker Engine 28 or later, so the worker refuses to start the Claude runner on an older engine.
- **A gateway container** (`worker/agent/gateway.mjs`) that holds the Anthropic key and the PatchDesk token and adds them to requests. It allows only Claude message calls for the configured model, and read-only PatchDesk calls for this run's ticket, resolved-ticket search, and run results.
- **The agent container**, which runs Claude Code and can reach only the gateway. It holds placeholder credentials.

The tool permissions are fixed in code, so ticket text cannot widen them. Each run records the exact permissions it started with. Shell commands are allowed because the container is the boundary, and the worker re-verifies the result elsewhere.

| Limit                                           | Default    | Enforced by                                      |
| ----------------------------------------------- | ---------- | ------------------------------------------------ |
| Tokens (uncached input + cache writes + output) | 200,000    | Gateway, outside the agent's reach               |
| Time                                            | 15 minutes | `timeout` in the container, and the worker       |
| Cost                                            | $3         | Claude Code's own estimate, inside the container |
| Turns                                           | 60         | Claude Code, inside the container                |

Cache reads are recorded but do not count toward the token limit. The last request before a limit can overshoot it. Reaching any limit fails the run, whatever its handoff says. Token counts and model IDs come from the gateway; cost and subagent usage come from Claude Code.

**Data sent to Anthropic during a run:** the ticket title and body, triage result, retrieved excerpts, any target repository file the agent reads, and command output.

**Known limits:** the reviewer's verdict comes from output produced inside the agent container, so it is a quality check, not a security control. The install step has internet access but runs before the agent and without credentials.
