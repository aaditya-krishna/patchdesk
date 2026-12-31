# The coding agent's container. Holds no credentials: see gateway.mjs.
# Build from the repository root:
#   docker build -f worker/agent/Dockerfile -t patchdesk-agent:local .
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git ripgrep \
  && rm -rf /var/lib/apt/lists/*

# Pinned to a release at least 14 days old, like every other dependency here.
RUN npm install -g @anthropic-ai/claude-code@2.1.346

# PatchDesk's read-only MCP server, installed from the lockfile.
WORKDIR /opt/patchdesk
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared packages/shared
COPY mcp-server mcp-server
RUN corepack pnpm install --frozen-lockfile --ignore-scripts --filter mcp-server...

COPY worker/agent/gateway.mjs worker/agent/mcp.json /opt/gateway/

USER node
WORKDIR /work
