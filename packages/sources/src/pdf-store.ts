import { randomUUID } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { pageMarkdownEvidence } from "./pdf-markdown.ts";
import {
  itemsToText,
  mathDensity,
  PDFJS_VERSION,
  type PdfOpener,
} from "./pdf-ops.ts";

export const PDF_TEXT_VERSION = 3;
// Raw item text/ordering did not change when converter provenance was added.
// Keep the semantic extraction identity separate from the text-store schema.
export const PDF_RAW_TEXT_VERSION = 2;
const SOURCE_CHARACTER = /^\S/u;
const GENERATED_LEADING_SYNTAX = /^(?:#{1,3} |(?: {2})*- )/u;
const GENERATED_PREFIX = /^(?:#{1,3} |(?: {2})*- )$/u;
const GENERATED_ESCAPED_PREFIX = /^(?:(?: {2})*- )?\\$/u;
function validSourceStart(page: PdfStoredPage): boolean {
  if (page.kind !== "text") {
    return page.sourceStart === null && page.markdown === "";
  }
  const start = page.sourceStart;
  if (
    start === null ||
    start >= page.markdown.length ||
    !SOURCE_CHARACTER.test(page.markdown.slice(start))
  ) {
    return false;
  }
  // A source offset may not split a surrogate pair. These are code-unit indexes,
  // the same convention used by the extraction output cap.
  const unit = page.markdown.charCodeAt(start);
  const preceding = page.markdown.charCodeAt(start - 1);
  if (
    unit >= 0xdc_00 &&
    unit <= 0xdf_ff &&
    preceding >= 0xd8_00 &&
    preceding <= 0xdb_ff
  ) {
    return false;
  }
  const prefix = page.markdown.slice(0, start);
  if (start === 0) {
    return !GENERATED_LEADING_SYNTAX.test(page.markdown);
  }
  if (GENERATED_PREFIX.test(prefix)) {
    return true;
  }
  return GENERATED_ESCAPED_PREFIX.test(prefix) && page.markdown[start] === "#";
}
const nullableLabel = Type.Union([Type.String(), Type.Null()]);
const PageSchema = Type.Object(
  {
    image_count: Type.Integer({ minimum: 0 }),
    kind: Type.Union([
      Type.Literal("text"),
      Type.Literal("image-only"),
      Type.Literal("empty"),
    ]),
    label: nullableLabel,
    markdown: Type.String(),
    math_density: Type.Number({ maximum: 1, minimum: 0 }),
    number: Type.Integer({ minimum: 1 }),
    rawText: Type.String(),
    sourceStart: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    text_length: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false }
);
const OutlineSchema = Type.Object(
  {
    depth: Type.Integer({ minimum: 0 }),
    label: nullableLabel,
    page: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    title: Type.String(),
  },
  { additionalProperties: false }
);
const EntrySchema = Type.Object(
  {
    outline: Type.Array(OutlineSchema),
    pageCount: Type.Integer({ minimum: 1 }),
    pages: Type.Array(PageSchema),
    pdfjsVersion: Type.Literal(PDFJS_VERSION),
    version: Type.Literal(PDF_TEXT_VERSION),
  },
  { additionalProperties: false }
);
export type PdfStoredPage = Static<typeof PageSchema>;
export type PdfOutlineEntry = Static<typeof OutlineSchema>;
export type PdfEntry = Static<typeof EntrySchema>;

export function validPdfEntry(raw: unknown): raw is PdfEntry {
  if (!Value.Check(EntrySchema, raw) || raw.pages.length !== raw.pageCount) {
    return false;
  }
  if (raw.pages.some((p, i) => p.number !== i + 1 || !validSourceStart(p))) {
    return false;
  }
  return raw.outline.every(
    (item, i) =>
      item.depth <= (i === 0 ? 0 : (raw.outline[i - 1]?.depth ?? -1) + 1) &&
      (item.page === null
        ? item.label === null
        : item.page <= raw.pageCount &&
          item.label === raw.pages[item.page - 1]?.label)
  );
}

// Every in-process caller for one store/hash shares a build, even across PdfLibrary instances.
const building = new Map<
  string,
  { promise: Promise<PdfEntry>; controller: AbortController }
>();

/** Private per-file cache (book extension, decisions.md §20). No source paths in entries;
 * future model-revision vector files can live beside text.json. */
export async function storedPdf(
  directory: string,
  hash: string,
  data: Uint8Array,
  opener: PdfOpener,
  signal?: AbortSignal
): Promise<PdfEntry> {
  const path = join(directory, hash, "text.json");
  signal?.throwIfAborted();
  let pending = building.get(path);
  if (!pending) {
    const controller = new AbortController();
    pending = {
      controller,
      promise: loadOrBuild(path, data, opener, controller.signal),
    };
    building.set(path, pending);
  }
  // Before commitment, any participant's abort cancels the shared work for all.
  // loadOrBuild checks that shared signal at the commit point. After commitment,
  // cancellation cannot revoke the result or delete another participant's entry.
  const { controller } = pending;
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const entry = await pending.promise;
    // No per-caller abort check here: a committed shared result belongs to all.
    // No in-memory cache: callers cannot mutate another result, and disk corruption is a miss.
    return structuredClone(entry);
  } finally {
    signal?.removeEventListener("abort", abort);
    if (building.get(path) === pending) {
      building.delete(path);
    }
  }
}

async function loadOrBuild(
  path: string,
  data: Uint8Array,
  opener: PdfOpener,
  signal?: AbortSignal
): Promise<PdfEntry> {
  try {
    const raw: unknown = JSON.parse(await readFile(path, "utf8"));
    if (validPdfEntry(raw)) {
      // A cache hit commits when the validated entry is accepted.
      signal?.throwIfAborted();
      return raw;
    }
  } catch {
    // Missing, unreadable, corrupt and incompatible entries are all misses.
  }
  signal?.throwIfAborted();
  const entry = await build(data, opener, signal);
  signal?.throwIfAborted();
  // FolderFile.write (access.ts:112-130): owner-only temporary file + atomic rename.
  // Both levels are owner-only; repair existing directory modes as well.
  const hashDirectory = dirname(path);
  await mkdir(dirname(hashDirectory), { mode: 0o700, recursive: true });
  await chmod(dirname(hashDirectory), 0o700);
  await mkdir(hashDirectory, { mode: 0o700, recursive: true });
  await chmod(hashDirectory, 0o700);
  const temp = `${path}.${randomUUID()}.tmp`;
  signal?.throwIfAborted();
  const handle = await open(temp, "wx", 0o600);
  try {
    try {
      await handle.writeFile(`${JSON.stringify(entry)}\n`, { signal });
    } finally {
      await handle.close();
    }
    signal?.throwIfAborted();
    // Commit point: dispatch rename in this same synchronous turn. Node's async
    // rename has no AbortSignal option (node:fs/promises rename API); once dispatched,
    // finish publication/cleanup and return success to every shared participant,
    // unless IO itself fails. Never undo publication on a later caller abort.
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
  return entry;
}

async function build(
  data: Uint8Array,
  opener: PdfOpener,
  signal?: AbortSignal
): Promise<PdfEntry> {
  const { doc, task } = await opener(data);
  try {
    signal?.throwIfAborted();
    const labels = await doc.getPageLabels();
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pages: PdfStoredPage[] = [];
    // One page walk: reuse the text content and operator list for Markdown and triage.
    // Triage copied from LearnHarness pdf-ops.ts:115-144; Markdown :256-275.
    for (let n = 1; n <= doc.numPages; n += 1) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const operators = await page.getOperatorList();
      const text = itemsToText(content.items);
      const converted = await pageMarkdownEvidence(
        page,
        content,
        operators.fnArray
      );
      pages.push({
        image_count: operators.fnArray.filter(
          (fn) => fn === pdfjs.OPS.paintImageXObject
        ).length,
        kind: converted.page.kind,
        label: labels?.[n - 1] ?? null,
        markdown: converted.page.kind === "text" ? converted.page.markdown : "",
        math_density: Math.round(mathDensity(text) * 10_000) / 10_000,
        number: n,
        // Research extract.mjs: raw item order and whitespace, NOT formatted Markdown.
        rawText: content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/gu, " ")
          .trim(),
        sourceStart: converted.sourceStart,
        text_length: text.length,
      });
      page.cleanup();
    }
    signal?.throwIfAborted();
    const outline = await readOutline(doc, pages, signal);
    signal?.throwIfAborted();
    return {
      outline,
      pageCount: doc.numPages,
      pages,
      pdfjsVersion: PDFJS_VERSION,
      version: PDF_TEXT_VERSION,
    };
  } finally {
    await task.destroy();
  }
}

type PdfDocument = Awaited<ReturnType<PdfOpener>>["doc"];
type OutlineNode = Awaited<ReturnType<PdfDocument["getOutline"]>>[number];

/** pdfjs-dist 6.3.289 types/src/display/api.d.ts:919-945,1010-1030:
 * getOutline returns a tree, dest is a named string or explicit array;
 * getDestination resolves names; getPageIndex(ref) is ZERO-based;
 * getPageLabels returns labels by zero-based page index, or null. */
async function readOutline(
  doc: PdfDocument,
  pages: readonly PdfStoredPage[],
  signal?: AbortSignal
): Promise<PdfOutlineEntry[]> {
  const out: PdfOutlineEntry[] = [];
  async function visit(
    items: readonly OutlineNode[],
    depth: number
  ): Promise<void> {
    for (const item of items) {
      signal?.throwIfAborted();
      let page: number | null = null;
      try {
        const destination: unknown =
          item.dest && typeof item.dest === "string"
            ? await doc.getDestination(item.dest)
            : item.dest;
        const ref: unknown = Array.isArray(destination) ? destination[0] : null;
        let index: number | null = null;
        if (typeof ref === "number") {
          index = ref;
        } else if (
          ref &&
          typeof ref === "object" &&
          "num" in ref &&
          "gen" in ref &&
          typeof ref.num === "number" &&
          typeof ref.gen === "number"
        ) {
          index = await doc.getPageIndex({ gen: ref.gen, num: ref.num });
        }
        if (
          index !== null &&
          Number.isInteger(index) &&
          index >= 0 &&
          index < pages.length
        ) {
          page = index + 1;
        }
      } catch {
        // A broken or external destination must not discard its title or children.
      }
      out.push({
        depth,
        label: page === null ? null : (pages[page - 1]?.label ?? null),
        page,
        title: item.title,
      });
      await visit(item.items as OutlineNode[], depth + 1);
    }
  }
  await visit((await doc.getOutline()) ?? [], 0);
  return out;
}
