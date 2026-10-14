import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

export const FrontmatterSchema = z.strictObject({
  id: z.string().regex(/^(doc\/[a-z0-9-]+|resolved\/RT-\d+)$/),
  title: z.string().min(1).max(300),
  kind: z.enum(["doc", "resolved_ticket"]),
  synthetic: z.boolean(),
  related: z.array(z.string()).optional(),
});

export interface CorpusDocument {
  id: string;
  kind: "doc" | "resolved_ticket";
  title: string;
  /** Repository-relative, forward slashes. */
  sourcePath: string;
  /** Markdown body without frontmatter. */
  content: string;
  contentHash: string;
  synthetic: boolean;
}

/** Minimal frontmatter parser: `key: value` lines, booleans, and `[a, b]` lists. */
export function parseFrontmatter(raw: string): { data: Record<string, unknown>; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!match) {
    throw new Error("Missing frontmatter block");
  }
  const data: Record<string, unknown> = {};
  for (const line of (match[1] ?? "").split("\n")) {
    if (!line.trim()) {
      continue;
    }
    const separator = line.indexOf(": ");
    if (separator === -1) {
      throw new Error(`Invalid frontmatter line: ${line}`);
    }
    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 2).trim();
    if (value === "true" || value === "false") {
      data[key] = value === "true";
    } else if (value.startsWith("[") && value.endsWith("]")) {
      data[key] = value
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
    } else {
      data[key] = value;
    }
  }
  return { data, body: normalized.slice(match[0].length).trim() };
}

export function hashContent(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Loads every Markdown file under the corpus directory (non-recursive per subdirectory). */
export async function loadCorpus(corpusDir: string, repoRoot: string): Promise<CorpusDocument[]> {
  const documents: CorpusDocument[] = [];
  for (const subdirectory of ["docs", "resolved-tickets"]) {
    const directory = path.join(corpusDir, subdirectory);
    const entries = (await fs.readdir(directory)).filter((name) => name.endsWith(".md")).sort();
    for (const name of entries) {
      const filePath = path.join(directory, name);
      const { data, body } = parseFrontmatter(await fs.readFile(filePath, "utf8"));
      const parsed = FrontmatterSchema.safeParse(data);
      if (!parsed.success) {
        throw new Error(`Invalid frontmatter in ${filePath}: ${parsed.error.message}`);
      }
      documents.push({
        id: parsed.data.id,
        kind: parsed.data.kind,
        title: parsed.data.title,
        sourcePath: path.relative(repoRoot, filePath).split(path.sep).join("/"),
        content: body,
        contentHash: hashContent(body),
        synthetic: parsed.data.synthetic,
      });
    }
  }
  const ids = new Set<string>();
  for (const document of documents) {
    if (ids.has(document.id)) {
      throw new Error(`Duplicate corpus id: ${document.id}`);
    }
    ids.add(document.id);
  }
  return documents;
}
