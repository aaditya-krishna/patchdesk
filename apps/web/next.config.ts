import type { NextConfig } from "next";

// Env lives in the repository root .env, shared with Prisma and docker compose.
// The package scripts start Next.js through scripts/next-with-root-env.mjs, which
// loads it first, so every Next.js process and worker inherits it. (Loading it
// here does not reach the server runtime in Next.js 16; see docs/ENGINEERING_LOG.md, M3.)

const nextConfig: NextConfig = {
  transpilePackages: ["@patchdesk/shared"],
  // Native ONNX runtime and model loading must run as plain Node modules, not bundled.
  serverExternalPackages: ["@huggingface/transformers", "onnxruntime-node"],
  poweredByHeader: false,
};

export default nextConfig;
