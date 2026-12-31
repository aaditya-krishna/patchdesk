import { getDb } from "@/lib/db/client";

/** Empties all tables. Only ever runs against TEST_DATABASE_URL (see vitest.config.ts). */
export async function resetDb(): Promise<void> {
  if (process.env["DATABASE_URL"] !== process.env["TEST_DATABASE_URL"]) {
    throw new Error("Refusing to reset a database that is not TEST_DATABASE_URL");
  }
  await getDb().$executeRawUnsafe(
    'TRUNCATE TABLE "PatchArtifact", "RunStep", "AgentRun", "Approval", "Ticket", "KnowledgeDocument", "DocumentChunk", "EvalResult", "EvalRun", "EvalCase" CASCADE',
  );
}

export function jsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}
