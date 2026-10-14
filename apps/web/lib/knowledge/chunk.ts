/** Version of the chunking rules. Bump when they change; ingestion re-chunks on mismatch. */
export const CHUNKER_VERSION = "md-sections-v1";

export interface Chunk {
  ordinal: number;
  /** Prefixed with the document title so each chunk stands on its own for retrieval. */
  content: string;
}

const MAX_CHUNK_CHARS = 900;

/**
 * Splits Markdown into chunks along `## ` sections, packing paragraphs up to
 * MAX_CHUNK_CHARS. Paragraphs are never split mid-text unless a single
 * paragraph is itself longer than the limit. Deterministic for a given input.
 */
export function chunkMarkdown(title: string, markdown: string): Chunk[] {
  const body = markdown.replace(/\r\n/g, "\n").replace(/^# .*\n+/, "");
  const sections = body
    .split(/\n(?=## )/)
    .map((section) => section.trim())
    .filter(Boolean);
  const pieces: string[] = [];

  for (const section of sections) {
    const headingMatch = /^## (.*)\n?/.exec(section);
    const heading = headingMatch ? headingMatch[1] : null;
    const text = headingMatch ? section.slice(headingMatch[0].length) : section;
    const paragraphs = text
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    const prefix = heading ? `${title} - ${heading}\n\n` : `${title}\n\n`;

    let current = "";
    const flush = (): void => {
      if (current) {
        pieces.push(prefix + current);
        current = "";
      }
    };
    for (const paragraph of paragraphs) {
      for (const part of splitLong(paragraph, MAX_CHUNK_CHARS - prefix.length)) {
        if (current && current.length + part.length + 2 > MAX_CHUNK_CHARS - prefix.length) {
          flush();
        }
        current = current ? `${current}\n\n${part}` : part;
      }
    }
    flush();
  }

  return pieces.map((content, ordinal) => ({ ordinal, content }));
}

function splitLong(paragraph: string, limit: number): string[] {
  if (paragraph.length <= limit) {
    return [paragraph];
  }
  const parts: string[] = [];
  let rest = paragraph;
  while (rest.length > limit) {
    const cut = rest.lastIndexOf(" ", limit);
    const index = cut > limit / 2 ? cut : limit;
    parts.push(rest.slice(0, index).trim());
    rest = rest.slice(index).trim();
  }
  if (rest) {
    parts.push(rest);
  }
  return parts;
}
