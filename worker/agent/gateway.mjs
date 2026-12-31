/**
 * The agent container's only way out. Runs in its own container per run.
 *
 *   :8080  Claude API: POST /v1/messages and /v1/messages/count_tokens only
 *   :8081  PatchDesk API: read-only, this run's ticket only
 *
 * The credentials live here and are added to each request, so the agent
 * container holds none. The token budget is enforced here too: the agent can
 * run commands, so a limit inside its own container could be bypassed.
 *
 * Every request is logged to stdout as one JSON line (no bodies, no secrets).
 * Node built-ins only.
 */
import http from "node:http";
import https from "node:https";
import { pathToFileURL } from "node:url";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const MODEL_PATHS = new Set(["/v1/messages", "/v1/messages/count_tokens"]);
const FORWARDED_HEADERS = ["content-type", "user-agent"];
const RETURNED_HEADERS = ["content-type", "retry-after", "request-id"];
/** anthropic-* headers change without notice and are safe to pass on: they hold no credentials. */
const isAnthropicHeader = (name) => name.startsWith("anthropic-");
const MAX_BODY_BYTES = 32 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 10 * 60 * 1000;

const COUNTERS = {
  input_tokens: "input",
  cache_creation_input_tokens: "cacheWrite",
  cache_read_input_tokens: "cacheRead",
  output_tokens: "output",
};

export function emptyUsage() {
  return { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
}

/** Usage is reported cumulatively within one response, so keep the largest value of each counter. */
export function mergeUsage(usage, reported) {
  for (const [field, name] of Object.entries(COUNTERS)) {
    if (Number.isFinite(reported?.[field])) {
      usage[name] = Math.max(usage[name], reported[field]);
    }
  }
}

/** Reads usage from a response as it streams past. Handles SSE and plain JSON bodies. */
export function createUsageReader(isStream) {
  const usage = emptyUsage();
  const decoder = new TextDecoder();
  let buffer = "";
  const readEvent = (line) => {
    if (!line.startsWith("data:")) return;
    try {
      const event = JSON.parse(line.slice(5));
      mergeUsage(usage, event.message?.usage);
      mergeUsage(usage, event.usage);
    } catch {
      // Not JSON (for example a ping): nothing to count.
    }
  };
  return {
    usage,
    write(chunk) {
      buffer += decoder.decode(chunk, { stream: true });
      if (!isStream) return;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      lines.forEach(readEvent);
    },
    end() {
      if (isStream) {
        readEvent(buffer);
        return;
      }
      try {
        mergeUsage(usage, JSON.parse(buffer).usage);
      } catch {
        // Error pages and empty bodies carry no usage.
      }
    },
  };
}

/** Tokens that count toward the budget. Cache reads are logged but not counted. */
export function budgetTokens(usage) {
  return usage.input + usage.cacheWrite + usage.output;
}

export function isAllowedPatchDeskRequest(method, url, ticketId) {
  if (method !== "GET") return false;
  const { pathname } = new URL(url, "http://gateway");
  return (
    pathname === `/api/tickets/${ticketId}` ||
    pathname === "/api/resolved-tickets" ||
    new RegExp(`^/api/runs/${UUID}$`).test(pathname)
  );
}

function log(entry) {
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

function refuse(response, status, type, message) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify({ type: "error", error: { type, message } }));
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function forward(upstream, request, headers, body, response, reader, done) {
  const url = new URL(request.url, upstream);
  const client = url.protocol === "https:" ? https : http;
  let finished = false;
  const finish = (status) => {
    if (finished) return;
    finished = true;
    reader?.end();
    done(status);
  };
  const outgoing = client.request(
    url,
    { method: request.method, headers: { ...headers, "accept-encoding": "identity" } },
    (incoming) => {
      const passed = {};
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (RETURNED_HEADERS.includes(name) || isAnthropicHeader(name)) passed[name] = value;
      }
      response.writeHead(incoming.statusCode, passed);
      incoming.on("data", (chunk) => {
        reader?.write(chunk);
        response.write(chunk);
      });
      incoming.on("end", () => {
        // Count before replying, so the next request sees the new total.
        finish(incoming.statusCode);
        response.end();
      });
      incoming.on("error", () => {
        finish(502);
        response.destroy();
      });
    },
  );
  outgoing.setTimeout(UPSTREAM_TIMEOUT_MS, () => outgoing.destroy(new Error("upstream timeout")));
  outgoing.on("error", (error) => {
    finish(502);
    if (!response.headersSent) refuse(response, 502, "api_error", `gateway: ${error.message}`);
    else response.destroy();
  });
  response.on("close", () => {
    // The client gave up: stop the request instead of paying for output nobody reads.
    if (!response.writableFinished) outgoing.destroy();
    finish(499);
  });
  outgoing.end(body);
}

export function createModelServer({ upstream, apiKey, tokenBudget, models }) {
  let spent = 0;
  return http.createServer((request, response) => {
    void (async () => {
      const { pathname } = new URL(request.url, "http://gateway");
      if (request.method === "HEAD" && pathname === "/api/hello") {
        response.writeHead(200).end(); // Claude Code's startup probe, answered here
        return;
      }
      if (request.method !== "POST" || !MODEL_PATHS.has(pathname)) {
        log({ kind: "denied", target: "model", method: request.method, path: pathname });
        refuse(response, 403, "permission_error", "Not allowed by the PatchDesk gateway");
        return;
      }
      const body = await readBody(request);
      const { model, stream } = JSON.parse(body.toString("utf8"));
      if (!models.includes(model)) {
        log({ kind: "denied", target: "model", method: "POST", path: pathname, model });
        refuse(response, 403, "permission_error", `Model ${model} is not allowed for this run`);
        return;
      }
      if (spent >= tokenBudget) {
        log({ kind: "budget_exhausted", spent, tokenBudget });
        // 400 is not retried by clients, unlike 429.
        refuse(response, 400, "invalid_request_error", "PatchDesk token budget exhausted");
        return;
      }
      const headers = { "x-api-key": apiKey, "content-length": body.length };
      for (const [name, value] of Object.entries(request.headers)) {
        if (FORWARDED_HEADERS.includes(name) || isAnthropicHeader(name)) headers[name] = value;
      }
      const counted = pathname === "/v1/messages";
      const reader = counted ? createUsageReader(stream === true) : null;
      forward(upstream, request, headers, body, response, reader, (status) => {
        if (!reader) return;
        spent += budgetTokens(reader.usage);
        log({ kind: "model", status, model, usage: reader.usage, spent });
      });
    })().catch((error) => {
      log({ kind: "error", target: "model", message: String(error.message) });
      if (!response.headersSent) {
        refuse(response, 400, "invalid_request_error", "Malformed request");
      }
    });
  });
}

export function createPatchDeskServer({ upstream, token, ticketId }) {
  return http.createServer((request, response) => {
    const { pathname } = new URL(request.url, "http://gateway");
    if (!isAllowedPatchDeskRequest(request.method, request.url, ticketId)) {
      log({ kind: "denied", target: "patchdesk", method: request.method, path: pathname });
      response.writeHead(403, { "content-type": "application/json" });
      const message = "Not allowed by the PatchDesk gateway";
      response.end(JSON.stringify({ error: { code: "forbidden", message } }));
      return;
    }
    const headers = { authorization: `Bearer ${token}`, accept: "application/json" };
    forward(upstream, request, headers, undefined, response, null, (status) => {
      log({ kind: "patchdesk", status, path: pathname });
    });
  });
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const modelPort = Number(process.env.GATEWAY_MODEL_PORT ?? 8080);
  const patchDeskPort = Number(process.env.GATEWAY_PATCHDESK_PORT ?? 8081);
  createModelServer({
    upstream: required("GATEWAY_MODEL_UPSTREAM"),
    apiKey: required("ANTHROPIC_API_KEY"),
    tokenBudget: Number(required("GATEWAY_TOKEN_BUDGET")),
    models: required("GATEWAY_MODELS").split(","),
  }).listen(modelPort, () => log({ kind: "ready", port: modelPort }));
  createPatchDeskServer({
    upstream: required("GATEWAY_PATCHDESK_UPSTREAM"),
    token: required("PATCHDESK_MCP_TOKEN"),
    ticketId: required("GATEWAY_TICKET_ID"),
  }).listen(patchDeskPort, () => log({ kind: "ready", port: patchDeskPort }));
  process.on("SIGTERM", () => process.exit(0));
  // It holds credentials, so it must not outlive its run if the worker dies.
  setTimeout(() => process.exit(0), Number(required("GATEWAY_LIFETIME_SECONDS")) * 1000);
}
