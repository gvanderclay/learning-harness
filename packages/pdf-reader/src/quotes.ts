import type { PdfRawPage } from "@learning-harness/sources";

export interface CheckedPdfQuote {
  readonly label: string | null;
  readonly page: number | null;
  readonly quote: string;
  readonly reason: string;
  readonly status: "verified" | "unverified";
}
const APPENDIX_START = /^```pdf-quotes[^\r\n]*\r?$/gmu;
const APPENDIX =
  /^```pdf-quotes\r?\n(?<json>[\s\S]*?)\r?\n```\r?\n(?:[^\S\r\n]*\r?\n)*Pages consulted:[^\n]*\s*$/u;
const PAGES_LINE = /^Pages consulted:[^\n]*$/gmu;
const WHITESPACE = /\s+/gu;
/** Shared with copied course-material checks; changes whitespace only, never punctuation or case. */
export const normalizeQuoteWhitespace = (text: string) =>
  text.replace(WHITESPACE, " ").trim();

/** Explicit bounded FINAL-only control contract. See design/pdf-reading-step3.md.
 * Whitespace-normalized substring, NOT answer/inference verification. */
export function checkPdfQuotes(
  finalText: string,
  pages: readonly PdfRawPage[],
  consulted: ReadonlySet<number>
) {
  const starts = [...finalText.matchAll(APPENDIX_START)];
  const start = starts[0]?.index;
  const prose = (start === undefined ? finalText : finalText.slice(0, start))
    .replace(PAGES_LINE, "")
    .trim();
  const match =
    start === undefined ? null : APPENDIX.exec(finalText.slice(start));
  let items: unknown;
  let warning: string | undefined;
  if (
    starts.length !== 1 ||
    !match ||
    (match.groups?.json?.length ?? 0) > 24_000
  ) {
    warning =
      "Missing, malformed, duplicate or oversized pdf-quotes appendix; no text quotes verified.";
  } else {
    try {
      items = JSON.parse(match.groups?.json ?? "");
      if (!Array.isArray(items) || items.length > 40) {
        warning =
          "Malformed pdf-quotes array or more than 40 entries; no text quotes verified.";
      }
    } catch {
      warning = "Malformed pdf-quotes JSON; no text quotes verified.";
    }
  }
  const quotes: CheckedPdfQuote[] =
    !warning && Array.isArray(items)
      ? items.map((item) => checkEntry(item, pages, consulted))
      : [];
  const section = [
    "Checked text quotes (substring only; not answer correctness or inference):",
    ...(warning ? [`WARNING: ${warning}`] : []),
    ...quotes.map(
      (q) =>
        `${q.status === "verified" ? "VERIFIED" : "UNVERIFIED"} — PDF page ${q.page ?? "unknown"}${q.label === null ? "" : ` (printed label ${JSON.stringify(q.label)})`}: ${JSON.stringify(q.quote)} — ${q.reason}`
    ),
    ...(quotes.some((q) => q.status === "verified")
      ? []
      : ["No verified text quotes. This does not verify the answer."]),
  ].join("\n");
  return { prose, quotes, section };
}

function checkEntry(
  item: unknown,
  pages: readonly PdfRawPage[],
  consulted: ReadonlySet<number>
): CheckedPdfQuote {
  const entry =
    item && typeof item === "object" && !Array.isArray(item)
      ? (item as Record<string, unknown>)
      : {};
  const page =
    typeof entry.page === "number" && Number.isSafeInteger(entry.page)
      ? entry.page
      : null;
  const quote =
    typeof entry.quote === "string" ? entry.quote.slice(0, 2000) : "";
  const source = pages.find((p) => p.number === page);
  let reason: string;
  if (
    Object.keys(entry).length !== 2 ||
    !("page" in entry) ||
    !("quote" in entry) ||
    page === null ||
    typeof entry.quote !== "string"
  ) {
    reason = "Malformed entry: expected only page integer and quote string.";
  } else if (entry.quote.length > 2000) {
    reason = "Quote exceeds 2000-character bound.";
  } else if (!normalizeQuoteWhitespace(quote)) {
    reason = "Empty quote.";
  } else if (!source) {
    reason = "Nonexistent PDF page.";
  } else if (!consulted.has(page)) {
    reason = "Page was not actually consulted.";
  } else if (!normalizeQuoteWhitespace(source.rawText)) {
    reason =
      "No extracted text on this page (visual evidence cannot verify a text quote).";
  } else if (
    normalizeQuoteWhitespace(source.rawText).includes(
      normalizeQuoteWhitespace(quote)
    )
  ) {
    return {
      label: source.label,
      page,
      quote,
      reason: "Whitespace-normalized substring found on the consulted page.",
      status: "verified",
    };
  } else {
    reason = "Quote not found on this page with whitespace normalization only.";
  }
  return {
    label: source?.label ?? null,
    page,
    quote,
    reason,
    status: "unverified",
  };
}
