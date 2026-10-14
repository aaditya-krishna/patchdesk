import "server-only";

import { getDb } from "../db/client";

export interface SourceSummary {
  id: string;
  title: string;
  kind: "doc" | "resolved_ticket";
  sourcePath: string;
}

/** Looks up cited source IDs. IDs with no matching document are returned as missing. */
export async function getSources(
  ids: readonly string[],
): Promise<{ found: SourceSummary[]; missing: string[] }> {
  if (ids.length === 0) {
    return { found: [], missing: [] };
  }
  const rows = await getDb().knowledgeDocument.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, title: true, kind: true, sourcePath: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    found: ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    }),
    missing: ids.filter((id) => !byId.has(id)),
  };
}
