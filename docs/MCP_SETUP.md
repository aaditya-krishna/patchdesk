# PatchDesk MCP server

A real MCP server built on the official TypeScript SDK (`@modelcontextprotocol/sdk` 1.31.0, stdio transport). It gives Claude Code read-only access to PatchDesk data through the authenticated REST API. It never touches the database directly.

## Tools

| Tool                      | Arguments                                          | Returns                                                                                            | Backed by                   | Status                                                            |
| ------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------- |
| `get_ticket`              | `ticket_id` (UUID)                                 | Report, status, triage (category, summary, acceptance criteria, missing information, evidence IDs) | `GET /api/tickets/{id}`     | working                                                           |
| `search_resolved_tickets` | `query` (1-1,000 chars), `limit` (1-10, default 5) | Resolved tickets with stable source IDs, titles, excerpts, scores, and source references           | `GET /api/resolved-tickets` | working                                                           |
| `get_run_results`         | `run_id` (UUID)                                    | Investigation steps and verification results                                                       | (M6)                        | **planned**: always returns an error saying runs do not exist yet |

All three are annotated `readOnlyHint: true`, `destructiveHint: false`. No tool exposes SQL, file access, shell execution, or writes (checked by `mcp-server/tests/tools.test.ts`). The reporter field is not returned to the agent.

## Security model

- The MCP server authenticates to the API with `Authorization: Bearer $PATCHDESK_MCP_TOKEN`. The API maps that token to the **`mcp-service` actor with the `viewer` role**, so every write endpoint returns 403. This was verified against a live server: `POST /api/tickets` with the token gives 403, and a wrong token gives 401.
- A request that presents any bearer token is resolved only as the service identity. A wrong token gets 401 and never falls back to fixture mode or a session.
- The token is compared in constant time (sha256 digests), must be at least 32 characters, and is never logged or put in `.mcp.json`. The server reads it from the environment or from the repository root `.env`.
- Ticket text and excerpts are returned as data. Each tool description tells the agent they are untrusted.

## Setup

1. Generate a token and add it to the root `.env` (never commit it):

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   # .env
   PATCHDESK_MCP_TOKEN=<value>
   PATCHDESK_API_URL=http://localhost:3000
   ```

2. Start the app: `pnpm dev`. The dev server reads the same `.env`, so it knows the token.
3. Claude Code picks up the project-scoped server from [`.mcp.json`](../.mcp.json) and asks you to approve it the first time:

   ```json
   {
     "mcpServers": {
       "patchdesk": {
         "command": "node",
         "args": [
           "${CLAUDE_PROJECT_DIR:-.}/node_modules/tsx/dist/cli.mjs",
           "${CLAUDE_PROJECT_DIR:-.}/mcp-server/src/index.ts"
         ]
       }
     }
   }
   ```

   Running `node` directly (instead of `pnpm` or `npx`) avoids the Windows `.cmd` shim problem for stdio servers.

4. Check it: run `/mcp` in Claude Code, or run a non-interactive session:

   ```bash
   claude -p "Call get_ticket for 00000000-0000-4000-8000-000000000001" \
     --mcp-config .mcp.json --strict-mcp-config --tools "" \
     --allowedTools mcp__patchdesk__get_ticket mcp__patchdesk__search_resolved_tickets \
     --output-format stream-json --verbose --no-session-persistence --max-budget-usd 1
   ```

## Redacted trace of a real session (2026-10-14)

This came from the command in step 4 (with a two-step prompt) against the seeded development database. Built-in tools were disabled (`--tools ""`), so the session could only use the PatchDesk tools. Redactions: session ID and working directory. Tool results are truncated to 700 characters. The token does not appear anywhere in the raw trace (checked with grep).

Prompt: _"Use the PatchDesk MCP tools only. 1) Call get_ticket with ticket_id 00000000-0000-4000-8000-000000000001. 2) Call search_resolved_tickets with a short query that describes that ticket and limit 3. Then reply in at most four lines: the ticket status, and the source IDs the search returned. Do not guess anything the tools did not return."_

```json
{
  "type": "system",
  "subtype": "init",
  "model": "claude-opus-5-5",
  "claude_code_version": "2.1.287",
  "permissionMode": "default",
  "mcp_servers": [{ "name": "patchdesk", "status": "connected", "source": "dynamic" }],
  "tools": [
    "mcp__patchdesk__get_run_results",
    "mcp__patchdesk__get_ticket",
    "mcp__patchdesk__search_resolved_tickets"
  ],
  "session_id": "<redacted>",
  "cwd": "<redacted>"
}

{
  "type": "assistant",
  "content": [
    { "type": "tool_use", "name": "mcp__patchdesk__get_ticket",
      "input": { "ticket_id": "00000000-0000-4000-8000-000000000001" } }
  ]
}

{
  "type": "user",
  "content": [
    { "type": "tool_result", "is_error": false,
      "content_excerpt": "{\n  \"id\": \"00000000-0000-4000-8000-000000000001\",\n  \"title\": \"Completing a task in a filtered view removes it from the wrong list\",\n  \"report\": \"Steps:\\n1. Filter the board by the label 'urgent'.\\n2. Mark the second task as complete.\\nExpected: that task is marked complete.\\nActual: the first task in the unfiltered list is marked complete instead.\\nVersion 1.4.2, Chrome.\",\n  \"status\": \"triaged\",\n  \"createdAt\": \"2026-10-14T08:19:22.146Z\",\n  \"triage\": {\n    \"adapter\": \"fixture\",\n    \"model\": \"fixture-rules-v1\",\n    \"category\": \"bug\",\n    \"severity\": \"medium\",\n    \"summary\": \"[fixture] Completing a task in a filtered view removes it from the wrong list\",\n    \"acceptanceCriteria\": [],\n    \"missi ...[truncated]" }
  ]
}

{
  "type": "assistant",
  "content": [
    { "type": "tool_use", "name": "mcp__patchdesk__search_resolved_tickets",
      "input": { "query": "completing task in filtered view marks wrong task complete", "limit": 3 } }
  ]
}

{
  "type": "user",
  "content": [
    { "type": "tool_result", "is_error": false,
      "content_excerpt": "{\n  \"retriever\": \"semantic\",\n  \"results\": [\n    {\n      \"sourceId\": \"resolved/RT-103\",\n      \"title\": \"RT-103: Bulk delete removed tasks that were not selected in a filtered view\",\n      \"excerpt\": \"RT-103: Bulk delete removed tasks that were not selected in a filtered view - Fix\\n\\nSelections are now stored and sent as task ids, and the server resolves tasks by id. ...\",\n      \"score\": 0.5713135515077811,\n      \"sourceReference\": \"knowledge/resolved-tickets/RT-103.md\"\n    },\n    {\n      \"sourceId\": \"resolved/RT-113\",\n  ...[truncated]" }
  ]
}

{
  "type": "assistant",
  "content": [
    { "type": "text",
      "text": "The ticket's status is `triaged`. Its triage came from the `fixture` adapter and is marked `insufficientEvidence: true`.\nI searched for \"completing task in filtered view marks wrong task complete\" (limit 3), and the semantic retriever returned these source IDs: `resolved/RT-103`, `resolved/RT-113`, `resolved/RT-110`." }
  ]
}

{
  "type": "result",
  "subtype": "success",
  "num_turns": 3,
  "duration_ms": 13110,
  "total_cost_usd": 0.138643,
  "session_id": "<redacted>"
}
```

The answer matches the tool output: the ticket status is `triaged`, the triage is labeled `fixture`, and the three source IDs are the ones the API returned. The session cost $0.14 (reported by Claude Code), took 3 turns, and ran for 13 s.
