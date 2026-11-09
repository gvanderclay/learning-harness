// Independent direct-path reference copied from LearnHarness 713377f
// src/agent/subagents/pdf-ops.ts:190-256, with byte input and teardown only.
import { documentToMarkdown, type PdfPage } from "../../src/pdf-markdown.ts";
import { openPdfBytes, parsePageSpec } from "../../src/pdf-ops.ts";

/** A page's Markdown, or "" for a page with no text (the agent renders those). */
function pageMarkdown(page: PdfPage): string {
  return page.kind === "text" ? page.markdown : "";
}

/** pdf_extract: Markdown of the requested pages, `--- Page N ---` headed. */
export async function directExtract(
  data: Uint8Array,
  pageSpec: string
): Promise<string> {
  const { doc, task } = await openPdfBytes(data);
  try {
    const pages = parsePageSpec(pageSpec, doc.numPages);
    if (pages.length === 0) {
      return "No pages selected — page spec matched nothing.";
    }
    const converted = await documentToMarkdown(doc, pages);
    return converted
      .map((page) => `--- Page ${page.number} ---\n${pageMarkdown(page)}`)
      .join("\n");
  } finally {
    await task.destroy();
  }
}

export interface PdfSearchHit {
  /** contextLines around the hit, `>>>` marking the hit line. */
  context: string;
  line: number;
  page: number;
}

/** pdf_search: keyword/regex across all pages with context lines.
 *  pageTexts rides along so the agent can extract a hit's full page without
 *  a second pass (the skill pipelines `search → extract` the same way). */
export async function directSearch(
  data: Uint8Array,
  query: string,
  opts?: { contextLines?: number; literal?: boolean }
): Promise<{ hits: PdfSearchHit[]; pageTexts: Map<number, string> }> {
  const contextLines = opts?.contextLines ?? 3;
  const { doc, task } = await openPdfBytes(data);
  try {
    let pattern: RegExp;
    if (opts?.literal) {
      pattern = new RegExp(escapeRegex(query), "i");
    } else {
      try {
        pattern = new RegExp(query, "i");
      } catch (err) {
        throw new Error(`Invalid regex: ${(err as Error).message}`, {
          cause: err,
        });
      }
    }
    const hits: PdfSearchHit[] = [];
    const pageTexts = new Map<number, string>();
    for (const page of await documentToMarkdown(doc)) {
      const i = page.number;
      const text = pageMarkdown(page);
      pageTexts.set(i, text);
      const lines = text.split("\n");
      for (let ln = 0; ln < lines.length; ln++) {
        if (!pattern.test(lines[ln]!)) {
          continue;
        }
        const start = Math.max(0, ln - contextLines);
        const end = Math.min(lines.length, ln + contextLines + 1);
        const context = lines
          .slice(start, end)
          .map((l, j) => `${start + j === ln ? ">>>" : "   "} ${l}`)
          .join("\n");
        hits.push({ context, line: ln + 1, page: i });
      }
    }
    return { hits, pageTexts };
  } finally {
    await task.destroy();
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
