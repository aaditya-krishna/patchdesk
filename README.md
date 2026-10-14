# PatchDesk

Turns a support ticket into an evidence-backed investigation and, for suitable bugs, a tested **draft** pull request that a developer reviews. PatchDesk never merges.

Status: milestone 2 of 7 (tickets end to end, with a labeled fixture triage adapter). See [`docs/ACCEPTANCE_CRITERIA.md`](docs/ACCEPTANCE_CRITERIA.md) for what is verified, and [`CLAUDE.md`](CLAUDE.md) for the full brief and conventions.

## Local setup

Requires Node 24+, pnpm 10, and Docker.

```bash
cp .env.example .env            # then set PATCHDESK_FIXTURE_MODE=true for local use
pnpm install
docker compose up -d db         # PostgreSQL 17 + pgvector on host port 5433
pnpm db:migrate
pnpm db:seed                    # 3 demo tickets, triaged by the fixture adapter
pnpm dev                        # http://localhost:3000
```

**Fixture mode** (`PATCHDESK_FIXTURE_MODE=true`) gives anonymous access as a labeled `fixture-developer` and shows a banner on every page. It is refused when `NODE_ENV=production`, so `pnpm build` fails while it is on. That is intentional.

**GitHub sign-in** needs `AUTH_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, and your login in `PATCHDESK_DEVELOPER_LOGINS`. It has not been verified yet (no OAuth app configured).

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test   # integration tests use TEST_DATABASE_URL
pnpm e2e                                   # Playwright; uses E2E_DATABASE_URL, port 3100
```

Integration and e2e tests wipe their own databases (`patchdesk_test`, `patchdesk_e2e`). They refuse to run against the development database.
