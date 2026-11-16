import type { PdfEntry } from "@learning-harness/sources";
import type { ArchiveFile, Source, Unit } from "./schema.ts";
import { sha256 } from "./storage.ts";

const WORD = /\S+/gu;
const FENCE = /^ {0,3}(?<run>`{3,}|~{3,})(?<tail>.*)$/u;
const ATX = /^ {0,3}(?<marks>#{1,6})\s+(?<title>.+?)(?:\s+#+\s*)?$/u;
const SETEXT = /^ {0,3}(?<marks>=+|-+)\s*$/u;
/** Same ceil(chars/4) estimate as session/compaction-core, not a tokenizer. */
export function sizeOf(text: string, bytes = Buffer.byteLength(text)) {
  return {
    bytes,
    tokens: Math.ceil(text.length / 4),
    words: text.match(WORD)?.length ?? 0,
  };
}
function headingAt(
  line: string,
  previous: string,
  index: number
): Omit<ArchiveFile["headings"][number], "end"> | undefined {
  const atx = ATX.exec(line)?.groups;
  if (atx?.marks && atx.title) {
    return { depth: atx.marks.length, start: index + 1, title: atx.title };
  }
  const setext = SETEXT.exec(line)?.groups;
  if (setext?.marks && previous.trim()) {
    return {
      depth: setext.marks.startsWith("=") ? 1 : 2,
      start: index,
      title: previous.trim(),
    };
  }
}
export function headingsOf(text: string): ArchiveFile["headings"] {
  const lines = text.split("\n");
  const headings: ArchiveFile["headings"] = [];
  let fence: { character: string; length: number } | undefined;
  for (const [index, line] of lines.entries()) {
    const marker = FENCE.exec(line)?.groups;
    if (marker?.run) {
      if (!fence) {
        fence = { character: marker.run.charAt(0), length: marker.run.length };
      } else if (
        marker.run.charAt(0) === fence.character &&
        marker.run.length >= fence.length &&
        !marker.tail?.trim()
      ) {
        fence = undefined;
      }
      continue;
    }
    if (!fence) {
      const heading = headingAt(line, lines[index - 1] ?? "", index);
      if (heading) {
        headings.push({ ...heading, end: lines.length });
      }
    }
  }
  for (const [index, heading] of headings.entries()) {
    const next = headings
      .slice(index + 1)
      .find((candidate) => candidate.depth <= heading.depth);
    heading.end = next ? next.start - 1 : lines.length;
  }
  return headings;
}
function pdfStarts(pdf: PdfEntry) {
  const top = pdf.outline.flatMap((entry) =>
    entry.depth === 0 && entry.page !== null
      ? [{ page: entry.page, title: entry.title }]
      : []
  );
  // Unresolvable, duplicate or reversed destinations cannot form disjoint ranges.
  const usable =
    top.length > 0 &&
    top.every((entry, i) => i === 0 || entry.page > (top[i - 1]?.page ?? 0));
  if (usable) {
    return [
      ...((top[0]?.page ?? 1) > 1 ? [{ page: 1, title: "Front matter" }] : []),
      ...top,
    ];
  }
  return Array.from({ length: Math.ceil(pdf.pageCount / 20) }, (_, i) => ({
    page: i * 20 + 1,
    title: `Pages ${i * 20 + 1}-${Math.min(pdf.pageCount, (i + 1) * 20)}`,
  }));
}
export function unitsFor(
  source: Source,
  pdfs: ReadonlyMap<string, PdfEntry>
): Unit[] {
  return source.files.flatMap((file): Unit[] => {
    const base = { path: file.path, source: source.id };
    const id = (start: number) =>
      `u-${sha256(JSON.stringify([source.id, file.path, start])).slice(0, 16)}`;
    if (file.kind === "text") {
      return [
        {
          ...base,
          end: file.lines,
          headings: file.headings,
          id: id(1),
          kind: "text",
          size: file.size,
          start: 1,
          title: file.path,
        },
      ];
    }
    if (file.kind === "binary") {
      return [];
    }
    const pdf = pdfs.get(file.hash);
    if (!pdf) {
      throw new Error(`Missing stored PDF: ${file.path}`);
    }
    const starts = pdfStarts(pdf);
    return starts.map((entry, i) => {
      const end = (starts[i + 1]?.page ?? pdf.pageCount + 1) - 1;
      const text = pdf.pages
        .slice(entry.page - 1, end)
        .map((page) => page.markdown)
        .join("\n");
      return {
        ...base,
        end,
        headings: [],
        id: id(entry.page),
        kind: "pdf",
        size: sizeOf(text),
        start: entry.page,
        title: entry.title,
      };
    });
  });
}
