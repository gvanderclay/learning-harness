import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { guardedPath, snapshot } from "./access.ts";
import { type Protection, requireProtectedDirectory } from "./paths.ts";
import {
  extractPages,
  openPdfBytes,
  PDFJS_VERSION,
  type PdfInfo,
  type PdfOpener,
  searchPages,
} from "./pdf-ops.ts";
import {
  type RenderedPdfPage,
  type RenderPdfOptions,
  renderDocumentPages,
} from "./pdf-render.ts";
import {
  PDF_RAW_TEXT_VERSION,
  type PdfOutlineEntry,
  type PdfStoredPage,
  storedPdf,
} from "./pdf-store.ts";
import type { SourceAccess } from "./tools.ts";

export interface PdfRawPage {
  readonly label: string | null;
  readonly number: number;
  readonly rawText: string;
}
export interface PdfSnapshot {
  readonly contentHash: string;
  readonly extractionVersion: string;
  readonly pages: readonly PdfRawPage[];
}

/** Private code-side evidence; never inject the whole document into a reader request. */
export interface PdfEvidence extends PdfSnapshot {
  readonly outline: readonly PdfOutlineEntry[];
  readonly pages: readonly PdfStoredPage[];
  readonly path: string;
}
export class PdfChangedError extends Error {
  constructor() {
    super("PDF content changed during reading; start a new reader run.");
    this.name = "PdfChangedError";
  }
}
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
    requireProtectedDirectory(this.#storeDirectory, options.protection);
    this.#opener = options.openDocument ?? openPdfBytes;
  }
  /** Policy-only canonical resolution; it grants no lasting access to later IO. */
  async resolvePath(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal
  ): Promise<string> {
    signal?.throwIfAborted();
    requireProtectedDirectory(this.#storeDirectory, access.protection);
    const policy = await snapshot(access.folders, access.protection);
    signal?.throwIfAborted();
    return guardedPath(path, policy);
  }
  async #source(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal,
    validate?: () => void
  ) {
    const absolute = await this.resolvePath(path, access, signal);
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
  async #entry(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal,
    expectedHash?: string
  ) {
    const { absolute, bytes } = await this.#source(path, access, signal);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (expectedHash !== undefined && hash !== expectedHash) {
      throw new PdfChangedError();
    }
    // Recheck descendants too: an existing per-hash/file symlink cannot move
    // private text outside the explicitly protected subtree.
    requireProtectedDirectory(
      join(this.#storeDirectory, hash, "text.json"),
      access.protection
    );
    return {
      absolute,
      entry: await storedPdf(
        this.#storeDirectory,
        hash,
        bytes,
        this.#opener,
        signal
      ),
      hash,
    };
  }
  /** Guarded structured adapter for bounded reader outputs and quote verification.
   * Fresh authorization/hash on each call; expectedHash is checked before cache work. */
  async evidence(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal,
    expectedHash?: string
  ): Promise<PdfEvidence> {
    const { absolute, hash, entry } = await this.#entry(
      path,
      access,
      signal,
      expectedHash
    );
    return {
      contentHash: hash,
      extractionVersion: `raw-items-v${PDF_RAW_TEXT_VERSION}/pdfjs-${PDFJS_VERSION}`,
      outline: entry.outline,
      pages: entry.pages,
      path: absolute,
    };
  }
  /** Guarded immutable/copy snapshot; no source path or unchecked hash lookup. */
  async snapshot(
    path: string,
    access: SourceAccess,
    signal?: AbortSignal,
    expectedHash?: string
  ): Promise<PdfSnapshot> {
    const { hash, entry } = await this.#entry(
      path,
      access,
      signal,
      expectedHash
    );
    return {
      contentHash: hash,
      extractionVersion: `raw-items-v${PDF_RAW_TEXT_VERSION}/pdfjs-${PDFJS_VERSION}`,
      pages: entry.pages.map(({ number, label, rawText }) => ({
        label,
        number,
        rawText,
      })),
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
    signal?: AbortSignal,
    expectedHash?: string
  ) {
    const { entry } = await this.#entry(path, access, signal, expectedHash);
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
    signal?: AbortSignal,
    expectedHash?: string
  ): Promise<RenderedPdfPage[]> {
    const { bytes } = await this.#source(path, access, signal, () => {
      const dpi = options.dpi ?? 150;
      if (!Number.isFinite(dpi) || dpi <= 0 || dpi / 72 === 0) {
        throw new Error("PDF render DPI must be finite and positive");
      }
    });
    if (
      expectedHash !== undefined &&
      createHash("sha256").update(bytes).digest("hex") !== expectedHash
    ) {
      throw new PdfChangedError();
    }
    return renderDocumentPages(
      await this.#opener(bytes),
      pages,
      options,
      signal
    );
  }
}
