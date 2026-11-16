import type { PdfEntry } from "@learning-harness/sources";
import { CHAPTER_MATERIAL_TOKENS } from "./limits.ts";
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
export const PDF_SPLIT_TOKENS = 50_000;
interface PdfNode {
  children: PdfNode[];
  page: number;
  title: string;
}
function pageGroups(nodes: PdfNode[], start: number, end: number): PdfNode[] {
  const groups: PdfNode[] = [];
  for (const node of nodes
    .filter((n) => n.page >= start && n.page <= end)
    .sort((a, b) => a.page - b.page)) {
    const last = groups.at(-1);
    if (last?.page === node.page) {
      last.title += ` / ${node.title}`;
      last.children.push(...node.children);
    } else {
      groups.push({ ...node, children: [...node.children] });
    }
  }
  return groups;
}
function pdfRanges(pdf: PdfEntry) {
  const roots: PdfNode[] = [];
  const stack: { depth: number; node: PdfNode }[] = [];
  for (const entry of pdf.outline) {
    while ((stack.at(-1)?.depth ?? -1) >= entry.depth) {
      stack.pop();
    }
    if (
      entry.page === null ||
      entry.page > pdf.pageCount ||
      (entry.depth > 0 && !stack.length)
    ) {
      continue;
    }
    const node: PdfNode = {
      children: [],
      page: entry.page,
      title: entry.title,
    };
    (stack.at(-1)?.node.children ?? roots).push(node);
    stack.push({ depth: entry.depth, node });
  }
  const ranges: { page: number; end: number; title: string }[] = [];
  const tokens = (start: number, end: number) =>
    sizeOf(
      pdf.pages
        .slice(start - 1, end)
        .map((p) => p.markdown)
        .join("\n")
    ).tokens;
  const blocks = (start: number, end: number, title?: string) => {
    for (let page = start; page <= end; page += 20) {
      const last = Math.min(end, page + 19);
      ranges.push({
        end: last,
        page,
        title: title
          ? `${title}, pages ${page}-${last}`
          : `Pages ${page}-${last}`,
      });
    }
  };
  const split = (nodes: PdfNode[], start: number, end: number, parent = "") => {
    const groups = pageGroups(nodes, start, end);
    const [first] = groups;
    if (!first) {
      if (parent && tokens(start, end) <= CHAPTER_MATERIAL_TOKENS) {
        ranges.push({ end, page: start, title: parent });
      } else {
        blocks(start, end, parent || undefined);
      }
      return;
    }
    if (first.page > start) {
      ranges.push({
        end: first.page - 1,
        page: start,
        title: parent || "Front matter",
      });
    }
    for (const [i, node] of groups.entries()) {
      const last = (groups[i + 1]?.page ?? end + 1) - 1;
      const title = parent ? `${parent}: ${node.title}` : node.title;
      const children = node.children.filter(
        (n) => n.page >= node.page && n.page <= last
      );
      if (tokens(node.page, last) > PDF_SPLIT_TOKENS && children.length) {
        split(children, node.page, last, title);
      } else if (tokens(node.page, last) > CHAPTER_MATERIAL_TOKENS) {
        blocks(node.page, last, title);
      } else {
        ranges.push({ end: last, page: node.page, title });
      }
    }
  };
  split(roots, 1, pdf.pageCount);
  return ranges;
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
    return pdfRanges(pdf).map((entry) => {
      const { end } = entry;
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
