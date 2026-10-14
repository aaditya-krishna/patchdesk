// Runs the Next.js CLI with the repository root .env loaded into the environment.
//
// Next.js only reads .env files from apps/web, and in Next.js 16 loading the root
// file from next.config.ts does not reach the server runtime. Node's
// --env-file-if-exists flag fails too, because Next.js forwards it through
// NODE_OPTIONS, where Node rejects it. Variables already set in the environment
// win over .env (so Playwright and CI can point at other databases).
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { config as loadEnv } from "dotenv";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnv({ path: path.resolve(webRoot, "../../.env"), quiet: true });

const nextBin = path.join(webRoot, "node_modules", "next", "dist", "bin", "next");
const child = spawn(process.execPath, [nextBin, ...process.argv.slice(2)], {
  cwd: webRoot,
  stdio: "inherit",
  env: process.env,
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
