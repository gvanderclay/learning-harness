import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { PdfStoredPage } from "./pdf-store.ts";

// Copied from LearnHarness 713377f src/agent/subagents/pdf-ops.ts:26-162,194-256
// (AGPL-3.0). IO now lives behind PdfLibrary's guarded entry points; these helpers
// take bytes or converted pages, never an unchecked filesystem path.
const require = createRequire(import.meta.url);
export const PDFJS_VERSION = (
  require("pdfjs-dist/package.json") as { version: string }
).version;
export function standardFontsDir(): string {
  // Upstream pdf-ops.ts:54-56 assumes root node_modules; pnpm needs package resolution.
  // Working path: spike/pdf-feasibility/render.mjs:23-27; literal slash is pdfjs's contract.
  return `${join(dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts")}/`;
}
export async function openPdfBytes(data: Uint8Array) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data,
    standardFontDataUrl: standardFontsDir(),
    verbosity: 0,
  });
  try {
    return { doc: await task.promise, task };
  } catch (error) {
    await task.destroy().catch(() => {
      /* Preserve the parse error, not a teardown error. */
    });
    throw error;
  }
}
export type PdfOpener = typeof openPdfBytes;
export interface PdfPageInfo {
  image_count: number;
  label: string | null;
  math_density: number;
  page: number;
  text_length: number;
}
export interface PdfInfo {
  mean_text_length: number;
  page_count: number;
  pages: PdfPageInfo[];
  path: string;
}
/** Concatenate a page's text items into a body string. */
export function itemsToText(items: unknown[]): string {
  let out = "";
  for (const it of items) {
    if (
      it &&
      typeof it === "object" &&
      "str" in (it as Record<string, unknown>)
    ) {
      const { str } = it as { str?: unknown };
      if (typeof str === "string") {
        out += str;
      }
    }
  }
  return out;
}

/** Math-flavored char fraction — the skill's heuristic, verbatim ranges. */
export function mathDensity(text: string): number {
  let mathChars = 0;
  for (const c of text) {
    const code = c.codePointAt(0)!;
    if (
      (code >= 0x22_00 && code <= 0x22_ff) || // Mathematical Operators
      (code >= 0x21_00 && code <= 0x21_4f) || // Letterlike Symbols
      (code >= 0x21_90 && code <= 0x21_ff) || // Arrows
      (code >= 0x27_c0 && code <= 0x27_ef) || // Misc Mathematical Symbols-A
      (code >= 0x29_80 && code <= 0x29_ff) || // Misc Mathematical Symbols-B
      (code >= 0x2a_00 && code <= 0x2a_ff) || // Supplemental Mathematical Operators
      (code >= 0x03_70 && code <= 0x03_ff) || // Greek
      (code >= 0x1_d4_00 && code <= 0x1_d7_ff) || // Mathematical Alphanumeric Symbols
      "∫∑∏√∂∇∞≈≠≤≥±×÷∈∉⊂⊃∪∩∧∨¬∀∃∅".includes(c)
    ) {
      mathChars++;
    }
  }
  return mathChars / Math.max(text.length, 1);
}

/** Parse 'all' | '1-5' | '1,3,7' | '3' into a sorted 1-indexed page list. */
export function parsePageSpec(spec: string, total: number): number[] {
  const trimmed = spec.trim().toLowerCase();
  if (trimmed === "all") {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages = new Set<number>();
  for (const part of spec.split(",")) {
    const p = part.trim();
    if (!p) {
      continue;
    }
    if (p.includes("-")) {
      const [startRaw, endRaw] = p.split("-", 2) as [string, string];
      const start = Math.max(1, Number.parseInt(startRaw, 10));
      const end = Math.min(total, Number.parseInt(endRaw, 10));
      for (let pg = start; pg <= end; pg++) {
        pages.add(pg);
      }
    } else {
      const pg = Number.parseInt(p, 10);
      if (pg >= 1 && pg <= total) {
        pages.add(pg);
      }
    }
  }
  return [...pages].sort((a, b) => a - b);
}

export interface PdfSearchHit {
  /** contextLines around the hit, `>>>` marking the hit line. */
  context: string;
  label: string | null;
  line: number;
  page: number;
}

/** pdf_search: keyword/regex across all pages with context lines.
 *  pageTexts rides along so the agent can extract a hit's full page without
 *  a second pass (the skill pipelines `search → extract` the same way). */
export function searchPages(
  pages: readonly PdfStoredPage[],
  query: string,
  opts?: { contextLines?: number; literal?: boolean }
): { hits: PdfSearchHit[]; pageTexts: Map<number, string> } {
  const contextLines = opts?.contextLines ?? 3;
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
  for (const page of pages) {
    const i = page.number;
    const text = page.markdown;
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
      hits.push({ context, label: page.label, line: ln + 1, page: i });
    }
  }
  return { hits, pageTexts };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function extractPages(
  pages: readonly PdfStoredPage[],
  pageSpec: string
): string {
  const selected = parsePageSpec(pageSpec, pages.length);
  if (selected.length === 0) {
    return "No pages selected — page spec matched nothing.";
  }
  return selected
    .map((n) => `--- Page ${n} ---\n${pages[n - 1]!.markdown}`)
    .join("\n");
}
