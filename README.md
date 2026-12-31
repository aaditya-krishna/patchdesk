# PatchDesk

Turns a support ticket into an evidence-backed investigation and, for suitable bugs, a tested **draft** pull request that a developer reviews. PatchDesk never merges.

Status: milestone 6 of 7 in progress: the agent pipeline works with a fixture runner and a mock model, but has never run with a real model or opened a real pull request. The remaining work needs an Anthropic API key and GitHub repositories. Milestones 1 to 5 are done (tickets, retrieval, triage with a labeled fixture adapter, a read-only MCP server, the `resolve-ticket` skill and subagents, and a demo target repository with six verified seeded bugs; the Claude triage adapter is built but unverified without an API key). See [`docs/ACCEPTANCE_CRITERIA.md`](docs/ACCEPTANCE_CRITERIA.md) for what is verified, and [`CLAUDE.md`](CLAUDE.md) for the full brief and conventions.

## Local setup

Requires Node 24+, pnpm 10, and Docker.

```bash
cp .env.example .env            # then set PATCHDESK_FIXTURE_MODE=true for local use
pnpm install
docker compose up -d db         # PostgreSQL 17 + pgvector on host port 5433
pnpm db:migrate
pnpm db:seed                    # 3 demo tickets + corpus ingest (first run downloads a ~90 MB embedding model)
pnpm dev                        # http://localhost:3000 (loads the root .env)
```

**Fixture mode** (`PATCHDESK_FIXTURE_MODE=true`) gives anonymous access as a labeled `fixture-developer` and shows a banner on every page. It is refused when `NODE_ENV=production`, so `pnpm build` fails while it is on. That is intentional.

**GitHub sign-in** needs `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, and your login in `PATCHDESK_DEVELOPER_LOGINS`. It has not been verified yet (no OAuth app configured).

**Claude triage:** set `ANTHROPIC_API_KEY` and `PATCHDESK_TRIAGE_ADAPTER=claude`. Ticket text is then sent to Anthropic; see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## MCP server

Claude Code picks up the read-only PatchDesk MCP server from `.mcp.json`. It needs `PATCHDESK_MCP_TOKEN` in `.env` and a running `pnpm dev`. See [`docs/MCP_SETUP.md`](docs/MCP_SETUP.md).

## Evals

```bash
pnpm evals --split dev --triage fixture          # retrieval + fixture triage baseline
pnpm evals --split dev --triage claude           # needs Anthropic credentials
pnpm evals --split heldout --confirm-heldout     # only after dev tuning is frozen
pnpm evals:patch                                 # investigates the seeded bugs with the fixture runner
pnpm evals:patch --runner claude --cases B3      # a real agent run; costs money
```

`evals:patch` needs a running `pnpm dev`, Docker, and no other worker. It never opens a pull request.

Reports are saved in `evals/reports/`, and the dashboard shows them under **Evals**. The dataset (48 synthetic cases) is in `evals/datasets/`.

## Demo target

`patchdesk-demo-target` is a separate repository. Set `PATCHDESK_TARGET_REPO_PATH` to your checkout, then run `pnpm seeded-bugs:verify` to confirm every seeded bug reproduces and its reference fix passes. The answer key is in [`evals/seeded-bugs/`](evals/seeded-bugs/README.md).

## Deployment

PatchDesk is not deployed. [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) has the instructions and says which parts have been tested.

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test   # integration tests use TEST_DATABASE_URL
pnpm e2e                                   # Playwright; uses E2E_DATABASE_URL, port 3100
```

Integration and e2e tests wipe their own databases (`patchdesk_test`, `patchdesk_e2e`). They refuse to run against the development database.
