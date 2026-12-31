# The production web app. Holds no secrets: every setting comes from the environment.
# Build from the repository root:
#   docker build -f apps/web/Dockerfile -t patchdesk-web .
FROM node:24-bookworm-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/

FROM base AS build
RUN pnpm install --frozen-lockfile --filter . --filter web...
COPY . .
RUN pnpm build

FROM base AS production
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --filter web...
# Included in the image so a new instance does not download it from Hugging Face.
# Must match EMBEDDING_MODEL.
RUN cd apps/web && node --input-type=module -e "\
  const { env, pipeline } = await import('@huggingface/transformers'); \
  env.cacheDir = '/app/.cache/models'; \
  await pipeline('feature-extraction', 'Xenova/all-MiniLM-L6-v2', { dtype: 'fp32' });"
COPY packages/shared packages/shared
COPY apps/web/next.config.ts apps/web/tsconfig.json apps/web/
COPY apps/web/scripts apps/web/scripts
COPY --from=build /app/apps/web/.next apps/web/.next
USER node
# Listens on $PORT, which Cloud Run sets.
CMD ["node", "apps/web/scripts/next-with-root-env.mjs", "start"]
