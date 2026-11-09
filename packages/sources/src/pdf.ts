import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { guardedPath, snapshot } from "./access.ts";
import { isWithin, type Protection, realSourcePath } from "./paths.ts";
import {
  extractPages,
  openPdfBytes,
  type PdfInfo,
  type PdfOpener,
  searchPages,
} from "./pdf-ops.ts";
import {
  type RenderedPdfPage,
  type RenderPdfOptions,
  renderDocumentPages,
} from "./pdf-render.ts";
import { type PdfOutlineEntry, storedPdf } from "./pdf-store.ts";
import type { SourceAccess } from "./tools.ts";

export interface PdfLibraryOptions {
  /** Byte-only seam for offline verification; default is pdfjs. Never accepts a path. */
  readonly openDocument?: PdfOpener;
  readonly protection: Protection;
  /** Entire subtree must be covered by explicit protectedRoots, named and canonical,
   * both here and in every call's SourceAccess. Directory-only denials do not suffice. */
  readonly storeDirectory: string;
}

/** Model-free PDF operations, under the same policy as the learner-file tools.
 * Path/stat/probe order and errors: LearnHarness 713377f
 * src/agent/subagents/pdf-reader.ts:171-183,403-416. Policy errors remain
 * SourceAccessError, not PDF-reader delivery strings (that layer is not built).
 */
export class PdfLibrary {
  readonly #storeDirectory: string;
  readonly #opener: PdfOpener;
  constructor(options: PdfLibraryOptions) {
    this.#storeDirectory = resolve(options.storeDirectory);
    requireProtectedStore(this.#storeDirectory, options.protection);
    this.#opener = options.openDocument ?? openPdfBytes;
  }
  async #source(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal,
    validate?: () => void
  ) {
    requireProtectedStore(this.#storeDirectory, access.protection);
    const policy = await snapshot(access.folders, access.protection);
    const absolute = guardedPath(path, policy);
    validate?.();
    signal?.throwIfAborted();
    const info = await stat(absolute);
    if (!info.isFile()) {
      throw new Error("not a regular file");
    }
    if (info.size === 0) {
      throw new Error("file is empty");
    }
    const bytes = new Uint8Array(await readFile(absolute, { signal }));
    return { absolute, bytes };
  }
  async #entry(path: string, access: SourceAccess, signal?: AbortSignal) {
    const { absolute, bytes } = await this.#source(path, access, signal);
    const hash = createHash("sha256").update(bytes).digest("hex");
    return {
      absolute,
      entry: await storedPdf(
        this.#storeDirectory,
        hash,
        bytes,
        this.#opener,
        signal
      ),
    };
  }
  /** Cheap parse-only probe: no page walk or stored entry. */
  async probe(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal
  ): Promise<void> {
    const { bytes } = await this.#source(path, access, signal);
    const { task } = await this.#opener(bytes);
    try {
      signal?.throwIfAborted();
    } finally {
      await task.destroy();
    }
  }
  async info(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal
  ): Promise<PdfInfo> {
    const { absolute, entry } = await this.#entry(path, access, signal);
    return {
      mean_text_length: Math.round(
        entry.pages.reduce((sum, p) => sum + p.text_length, 0) /
          Math.max(entry.pageCount, 1)
      ),
      page_count: entry.pageCount,
      pages: entry.pages.map((p) => ({
        image_count: p.image_count,
        label: p.label,
        math_density: p.math_density,
        page: p.number,
        text_length: p.text_length,
      })),
      path: absolute,
    };
  }
  async extract(
    path: string,
    access: SourceAccess,
    pageSpec: string,
    signal?: AbortSignal
  ): Promise<string> {
    const { entry } = await this.#entry(path, access, signal);
    return extractPages(entry.pages, pageSpec);
  }
  async search(
    path: string,
    access: SourceAccess,
    query: string,
    options?: { contextLines?: number; literal?: boolean },
    signal?: AbortSignal
  ) {
    const { entry } = await this.#entry(path, access, signal);
    return searchPages(entry.pages, query, options);
  }
  async outline(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal
  ): Promise<PdfOutlineEntry[]> {
    return (await this.#entry(path, access, signal)).entry.outline;
  }
  /** Rendering deliberately bypasses the text store and opens the PDF on every call. */
  async render(
    path: string,
    access: SourceAccess,
    pages: number[],
    options: RenderPdfOptions = {},
    signal?: AbortSignal
  ): Promise<RenderedPdfPage[]> {
    const { bytes } = await this.#source(path, access, signal, () => {
      const dpi = options.dpi ?? 150;
      if (!Number.isFinite(dpi) || dpi <= 0 || dpi / 72 === 0) {
        throw new Error("PDF render DPI must be finite and positive");
      }
    });
    return renderDocumentPages(
      await this.#opener(bytes),
      pages,
      options,
      signal
    );
  }
}

function requireProtectedStore(
  directory: string,
  protection: Protection
): void {
  // A predicate denying the directory (e.g. basename-only .env) says nothing
  // about descendants. Only explicit roots establish subtree protection.
  // Match deniedCheck's named/canonical roots, including missing descendants,
  // without treating arbitrary denied predicates or home denials as store roots.
  const roots = protection.protectedRoots.flatMap((root) => [
    resolve(root),
    realSourcePath(resolve(root)),
  ]);
  if (
    ![directory, realSourcePath(directory)].every((path) =>
      roots.some((root) => isWithin(path, root))
    )
  ) {
    throw new Error(
      "PDF storeDirectory must be a protected location under the source-access policy"
    );
  }
}
