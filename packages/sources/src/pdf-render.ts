import type { PdfOpener } from "./pdf-ops.ts";
// Copied from LearnHarness 713377f src/agent/subagents/headless.ts:50-59,
// 369-415,469-575 (AGPL-3.0). PdfLibrary guards/opens bytes before this slice;
// no renderDir, browser, temporary images or model resizing is imported.
export interface RenderPdfOptions {
  dpi?: number;
}
export interface RenderedPdfPage {
  page: number;
  png: Buffer;
}
export function providerSafePng(png: Buffer): Buffer {
  const SIG_LEN = 8;
  if (
    png.length < SIG_LEN + 12 ||
    png.subarray(0, SIG_LEN).toString("hex") !== "89504e470d0a1a0a"
  ) {
    return png;
  }
  // Walk the chunks once, merging the IDAT split into its canonical
  // single-chunk form (first IDAT's position, concatenated payload).
  const parts: Array<{ type: string; data: Buffer }> = [];
  let off = SIG_LEN;
  while (off + 12 <= png.length) {
    const len = png.readUInt32BE(off);
    if (off + 12 + len > png.length) {
      break; // truncated tail — leave as-is
    }
    parts.push({
      data: png.subarray(off + 8, off + 8 + len),
      type: png.subarray(off + 4, off + 8).toString("ascii"),
    });
    off += 12 + len;
  }
  const idats = parts.filter((p) => p.type === "IDAT");
  if (idats.length < 2) {
    return png; // already canonical
  }
  const merged = Buffer.concat(idats.map((p) => p.data));
  let emittedIdat = false;
  const out: Buffer[] = [png.subarray(0, SIG_LEN)];
  for (const p of parts) {
    if (p.type !== "IDAT") {
      out.push(chunk(p.type, p.data));
    } else if (!emittedIdat) {
      out.push(chunk("IDAT", merged));
      emittedIdat = true;
    }
  }
  return Buffer.concat(out);
}

/** One PNG chunk (length + type + data + CRC32) — the spec's exact layout. */
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** CRC-32 (PNG's polynomial, table-less) for chunk checksums. */
function crc32(buf: Buffer): number {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xed_b8_83_20 & -(c & 1));
    }
  }
  return ~c >>> 0;
}

export const MAX_PDF_CANVAS_PIXELS = 16_000_000;
export const MAX_PDF_CANVAS_SIDE = 8192;

/** Plan the allocation from the scale-1 viewport (including PDF rotation).
 *  Keep ordinary DPI/ceil arithmetic unchanged; oversized pages lose scale,
 *  never gain it. Exported as a pure seam so extreme geometry needs no canvas. */
export function pdfCanvasGeometry(
  baseWidth: number,
  baseHeight: number,
  dpi: number
): {
  scale: number;
  width: number;
  height: number;
} {
  if (![baseWidth, baseHeight].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error("PDF page dimensions must be finite and positive");
  }
  if (!Number.isFinite(dpi) || dpi <= 0 || dpi / 72 === 0) {
    throw new Error("PDF render DPI must be finite and positive");
  }
  // Limit sides first, so the area calculation cannot overflow even when
  // the unscaled page dimensions or requested DPI are enormous.
  let scale = Math.min(
    dpi / 72,
    MAX_PDF_CANVAS_SIDE / baseWidth,
    MAX_PDF_CANVAS_SIDE / baseHeight
  );
  const area = baseWidth * scale * (baseHeight * scale);
  if (area > MAX_PDF_CANVAS_PIXELS) {
    scale *= Math.sqrt(MAX_PDF_CANVAS_PIXELS / area);
  }
  const dimensions = (s: number) => ({
    height: Math.max(1, Math.ceil(baseHeight * s)),
    width: Math.max(1, Math.ceil(baseWidth * s)),
  });
  const fits = ({ width, height }: { width: number; height: number }) =>
    width <= MAX_PDF_CANVAS_SIDE &&
    height <= MAX_PDF_CANVAS_SIDE &&
    width * height <= MAX_PDF_CANVAS_PIXELS;
  // Ceil can put an otherwise bounded floating-point viewport over budget.
  // Find a safe scale rather than clipping the viewport or allocating first.
  if (!fits(dimensions(scale))) {
    let low = 0;
    let high = scale;
    for (let i = 0; i < 64; i++) {
      const mid = low + (high - low) / 2;
      if (fits(dimensions(mid))) {
        low = mid;
      } else {
        high = mid;
      }
    }
    scale = low;
  }
  if (scale <= 0 || baseWidth * scale === 0 || baseHeight * scale === 0) {
    throw new Error(
      "PDF page dimensions cannot be rendered at a positive scale"
    );
  }
  return { scale, ...dimensions(scale) };
}

export async function renderDocumentPages(
  opened: Awaited<ReturnType<PdfOpener>>,
  pages: number[],
  opts: RenderPdfOptions = {},
  signal?: AbortSignal
): Promise<RenderedPdfPage[]> {
  const dpi = opts.dpi ?? 150;
  if (!Number.isFinite(dpi) || dpi <= 0 || dpi / 72 === 0) {
    throw new Error("PDF render DPI must be finite and positive");
  }
  // NATIVE CANVAS (Wave E, owner 2026-10-10): pdfjs paints into
  // @napi-rs/canvas in this process — no browser involved. pdfjs-dist v6's
  // own Node integration IS @napi-rs/canvas (its optionalDependency: the
  // NodeCanvasFactory requires it), so the paint engine is the exact code
  // that used to run in the Chrome shim tab; only the canvas host changed
  // (Skia in-process instead of a DOM canvas). Text-side pdf tools never
  // needed a browser; now renders don't either.
  const { doc, task: loadingTask } = opened;
  try {
    const { createCanvas } = await import("@napi-rs/canvas");
    const out: RenderedPdfPage[] = [];
    for (const pageNo of pages) {
      signal?.throwIfAborted();
      if (pageNo < 1 || pageNo > doc.numPages) {
        continue;
      }
      const pg = await doc.getPage(pageNo);
      const base = pg.getViewport({ scale: 1 });
      const geometry = pdfCanvasGeometry(base.width, base.height, dpi);
      const vp = pg.getViewport({ scale: geometry.scale });
      const canvas = createCanvas(geometry.width, geometry.height);
      const ctx = canvas.getContext("2d");
      // pdfjs's render types speak the DOM context; @napi-rs/canvas's
      // context is the same 2D API implemented over Skia.
      await pg.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: ctx as unknown as CanvasRenderingContext2D,
        viewport: vp,
      }).promise;
      out.push({
        page: pageNo,
        // Skia-encoded PNG → providerSafePng for the same single-IDAT
        // canonical form every other vision-model image gets.
        png: providerSafePng(canvas.toBuffer("image/png")),
      });
    }
    signal?.throwIfAborted();
    return out;
  } finally {
    await loadingTask.destroy().catch(() => {
      /* Upstream ignores teardown errors. */
    });
  }
}
