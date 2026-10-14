/**
 * PatchDesk MCP server (stdio). Read-only tools backed by the PatchDesk REST API.
 *
 * Env: PATCHDESK_API_URL (default http://localhost:3000), PATCHDESK_MCP_TOKEN (required).
 * Both may come from the process environment or the repository root .env (the
 * environment wins). Logs go to stderr only; stdout carries the MCP protocol.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { config as loadEnv } from "dotenv";

import { HttpPatchDeskApi } from "./api-client";
import { registerPatchDeskTools } from "./tools";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
loadEnv({ path: path.join(repoRoot, ".env"), quiet: true });

async function main(): Promise<void> {
  const token = process.env["PATCHDESK_MCP_TOKEN"];
  if (!token) {
    throw new Error("PATCHDESK_MCP_TOKEN is not set");
  }
  const baseUrl = process.env["PATCHDESK_API_URL"] ?? "http://localhost:3000";
  const server = new McpServer({ name: "patchdesk", version: "0.1.0" });
  registerPatchDeskTools(server, new HttpPatchDeskApi(baseUrl, token));
  await server.connect(new StdioServerTransport());
  console.error(`[patchdesk-mcp] ready (api ${baseUrl})`);
}

main().catch((error: unknown) => {
  console.error(`[patchdesk-mcp] fatal: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
