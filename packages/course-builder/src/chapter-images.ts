import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ImageContent, TextContent } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@learning-harness/models";
import { openPdfBytes, renderDocumentPages } from "@learning-harness/sources";
import type { Material } from "./chapter-material.ts";
import { referenceSpan } from "./chapter-material.ts";
import type { Chapter, Lesson } from "./chapter-schema.ts";
import { dataBlock } from "./outline.ts";
import type { Build } from "./schema.ts";
import { sha256 } from "./storage.ts";

export const CHAPTER_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const CHAPTER_IMAGES_PER_REQUEST = 32;
export const CHAPTER_IMAGE_DPI = 100;
type Page = NonNullable<Chapter["images"]>["pages"][number];
export interface ChapterImages {
  coverage: NonNullable<Chapter["images"]>;
  images: Map<Page, ImageContent>;
}
async function renderPage(
  bytes: Buffer,
  row: Page,
  signal?: AbortSignal
): Promise<Buffer> {
  const [rendered] = await renderDocumentPages(
    await openPdfBytes(new Uint8Array(bytes)),
    [row.page],
    { dpi: CHAPTER_IMAGE_DPI },
    signal
  );
  if (!rendered) {
    throw new Error(
      `Renderer returned no image for ${row.path} page ${row.page}.`
    );
  }
  return rendered.png;
}
export async function chapterImages(
  root: string,
  build: Build,
  material: Material,
  runtimes: ModelRuntime[],
  signal?: AbortSignal
): Promise<ChapterImages> {
  const coverage: NonNullable<Chapter["images"]> = {
    dpi: CHAPTER_IMAGE_DPI,
    maxBytes: CHAPTER_IMAGE_MAX_BYTES,
    maxPerRequest: CHAPTER_IMAGES_PER_REQUEST,
    pages: [],
  };
  const images = new Map<Page, ImageContent>();
  for (const file of material.files) {
    const archived = build.sources
      .find((s) => s.id === file.source)
      ?.files.find((f) => f.path === file.path);
    if (!archived) {
      throw new Error("Missing archived image material.");
    }
    const eligible = [...file.imagePages].sort((a, b) => a - b);
    for (const page of eligible) {
      const row: Page = {
        bytes: 0,
        checker: "not referenced",
        page,
        path: file.path,
        source: file.source,
        writer: "not supplied",
      };
      coverage.pages.push(row);
    }
    const selected = coverage.pages.filter(
      (p) => p.source === file.source && p.path === file.path
    );
    if (
      !(
        selected.length && runtimes.some((r) => r.model.input.includes("image"))
      )
    ) {
      continue;
    }
    signal?.throwIfAborted();
    const bytes = await readFile(join(root, "archive/files", archived.hash));
    if (sha256(bytes) !== archived.hash) {
      throw new Error(`Corrupt archive file: ${file.path}`);
    }
    // Bound native output held before the byte limit is checked. Each request
    // selects its own pages later, so a checker can see a page beyond the writer cap.
    for (const row of selected) {
      const png = await renderPage(bytes, row, signal);
      row.bytes = png.length;
      if (row.bytes <= CHAPTER_IMAGE_MAX_BYTES) {
        images.set(row, {
          data: png.toString("base64"),
          mimeType: "image/png",
          type: "image",
        });
      }
    }
  }
  return { coverage, images };
}
function referencesPage(lesson: Lesson, page: Page): boolean {
  return lesson.references.some((ref) => {
    const span = referenceSpan(ref);
    return Boolean(
      "pages" in ref &&
        ref.source === page.source &&
        ref.path === page.path &&
        span &&
        span.start <= page.page &&
        span.end >= page.page
    );
  });
}
function deliveryStatus(
  vision: boolean,
  count: number,
  limit: number,
  bytes: number,
  byteLimit: number
): string {
  if (!vision) {
    return "model has text input only";
  }
  if (count >= limit) {
    return "images-per-request limit";
  }
  if (bytes > byteLimit) {
    return "image-size limit";
  }
  return "supplied";
}
export function imageParts(
  prepared: ChapterImages,
  runtime: ModelRuntime,
  role: "writer" | "checker",
  run: string,
  lesson?: Lesson
): (TextContent | ImageContent)[] {
  const parts: (TextContent | ImageContent)[] = [];
  let supplied = 0;
  const limit = Math.min(
    CHAPTER_IMAGES_PER_REQUEST,
    runtime.model.inputLimits?.images?.maxPerRequest ??
      Number.POSITIVE_INFINITY,
    runtime.model.inputLimits?.images?.maxPerMessage ?? Number.POSITIVE_INFINITY
  );
  const byteLimit = Math.min(
    CHAPTER_IMAGE_MAX_BYTES,
    runtime.model.inputLimits?.images?.resize?.maxBytes ??
      Number.POSITIVE_INFINITY
  );
  for (const page of prepared.coverage.pages) {
    if (lesson && !referencesPage(lesson, page)) {
      continue;
    }
    const image = prepared.images.get(page);
    const status = deliveryStatus(
      runtime.model.input.includes("image"),
      supplied,
      limit,
      page.bytes,
      byteLimit
    );
    // Preserve any actual delivery when several lessons cite the same page.
    if (page[role] !== "supplied") {
      page[role] = status;
    }
    parts.push({
      text: dataBlock(run, "PAGE IMAGE", {
        page: page.page,
        path: page.path,
        source: page.source,
        status,
      }),
      type: "text",
    });
    if (status === "supplied" && image) {
      parts.push(image);
      supplied += 1;
    }
  }
  return parts;
}
