import type { PdfRawPage } from "@learning-harness/sources";

export const CHUNKER_VERSION = "raw-250-page120-v1";
export interface Passage {
  readonly firstPage: number;
  readonly id: string;
  readonly labels: readonly {
    readonly page: number;
    readonly label: string | null;
  }[];
  readonly lastPage: number;
  readonly text: string;
}

/** Exact research extract.mjs algorithm; no title/heading/filename heuristics. */
export function chunkPages(
  contentHash: string,
  pages: readonly PdfRawPage[]
): Passage[] {
  const out: Passage[] = [];
  let buffer: string[] = [],
    firstPage = 0,
    lastPage = 0;
  const flush = () => {
    if (buffer.length) {
      out.push({
        firstPage,
        id: `${contentHash}:${CHUNKER_VERSION}:${out.length}`,
        labels: pages
          .filter((p) => p.number >= firstPage && p.number <= lastPage)
          .map((p) => ({ label: p.label, page: p.number })),
        lastPage,
        text: buffer.join(" "),
      });
    }
    buffer = [];
    firstPage = 0;
  };
  for (const page of pages) {
    const words = page.rawText.split(" ").filter(Boolean);
    let k = 0;
    while (k < words.length) {
      if (!firstPage) {
        firstPage = page.number;
      }
      lastPage = page.number;
      const take = Math.min(250 - buffer.length, words.length - k);
      buffer.push(...words.slice(k, k + take));
      k += take;
      if (buffer.length >= 250) {
        flush();
      }
    }
    if (buffer.length >= 120) {
      flush();
    }
  }
  flush();
  return out;
}
