/**
 * Ingests knowledge/ into the database: chunking, keyword data, and (when
 * EMBEDDING_PROVIDER is set) embeddings. Idempotent. Run with `pnpm knowledge:ingest`.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";

import { config as loadEnv } from "dotenv";

import { disconnectDb, getDb } from "../lib/db/client";
import { getEmbeddingProvider } from "../lib/embeddings";
import { loadCorpus } from "../lib/knowledge/corpus";
import { ingestCorpus, type IngestReport } from "../lib/knowledge/ingest";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

export async function ingestKnowledge(): Promise<IngestReport> {
  const documents = await loadCorpus(path.join(repoRoot, "knowledge"), repoRoot);
  return ingestCorpus(getDb(), documents, getEmbeddingProvider());
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  loadEnv({ path: path.join(repoRoot, ".env"), quiet: true });
  ingestKnowledge()
    .then((report) => {
      console.log("Knowledge ingest complete:", JSON.stringify(report));
      if (!report.embeddingModel) {
        console.log(
          "EMBEDDING_PROVIDER is not set: chunks have no embeddings; semantic retrieval is disabled.",
        );
      }
    })
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => {
      void disconnectDb();
    });
}
