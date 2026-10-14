# Architecture

Status as of M4 (2026-10-14). Sections marked _planned_ describe design, not running code.

## Components

| Component                                             | Location                                  | Status                                                                     |
| ----------------------------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------- |
| Dashboard and REST API (Next.js 16 App Router)        | `apps/web`                                | working                                                                    |
| PostgreSQL 17 + pgvector 0.8.7 (Docker Compose)       | `docker-compose.yml`                      | working                                                                    |
| Ticket services and lifecycle                         | `apps/web/lib/services/tickets.ts`        | working                                                                    |
| Fixture triage adapter                                | `apps/web/lib/services/triage/fixture.ts` | fixture                                                                    |
| Claude triage adapter                                 | `apps/web/lib/llm/claude-triage.ts`       | working in tests with mocks; **real API call unverified** (no credentials) |
| Knowledge ingestion and chunking                      | `apps/web/lib/knowledge`                  | working                                                                    |
| Local embeddings (transformers.js)                    | `apps/web/lib/embeddings/local.ts`        | working                                                                    |
| Fixture embeddings (tests only)                       | `apps/web/lib/embeddings/fixture.ts`      | fixture                                                                    |
| Keyword (tsvector) and semantic (pgvector) retrievers | `apps/web/lib/services/retrieval.ts`      | working                                                                    |
| Eval runner                                           | `evals/`                                  | working                                                                    |
| MCP server, skill, subagents                          | `mcp-server/`, `.claude/`                 | see below                                                                  |
| Worker, sandbox, draft PRs                            | `worker/`                                 | planned (M6)                                                               |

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

| Piece                       | Location                             | Development workflow                                                                   | Patch workflow                                                        | Status                                                                                  |
| --------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| PatchDesk MCP server        | `mcp-server/`, `.mcp.json`           | Yes: a developer's Claude Code session can read tickets and resolved history           | Yes: the worker's Claude Code run uses the same read-only tools       | working (real session traced in `docs/MCP_SETUP.md`)                                    |
| `resolve-ticket` skill      | `.claude/skills/resolve-ticket/`     | Yes: a developer can run `/resolve-ticket <id>` in a checkout of the target repository | Yes: the worker invokes it non-interactively for an approved run (M6) | loads in Claude Code (verified); not yet run end to end (no target repository until M5) |
| `bug-investigator` subagent | `.claude/agents/bug-investigator.md` | Yes, through the skill or on request                                                   | Yes, through the skill (step 1)                                       | loads (verified); no recorded invocation yet                                            |
| `patch-reviewer` subagent   | `.claude/agents/patch-reviewer.md`   | Optional, for reviewing a developer's own patch                                        | Required, through the skill (step 7)                                  | loads (verified); no recorded invocation yet                                            |

Both subagents are read-only by configuration (`tools` allowlists with no Write, Edit, or Bash; `disallowedTools` repeats that). The skill's only pre-approved command is its own check script.

The skill's repeatable step (running a check and classifying it as `passed`, `failed`, or `not_run` from a parsed JSON report) lives in `scripts/run-check.ts` and has unit and subprocess tests in `apps/web/tests/unit/skill-run-check.test.ts`. The handoff format the skill writes is `HandoffSchema` in `packages/shared/src/handoff.ts`. The worker will validate it in M6 and re-check the referenced check files rather than trusting the claimed outcome.

The added latency and cost of each subagent will be measured in M6 and M7, on the same seeded bugs with and without the subagent.
