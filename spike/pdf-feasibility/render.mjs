// Step 0 item 2: render PDF pages with pdfjs-dist into @napi-rs/canvas, copying
// LearnHarness 713377f src/agent/subagents/headless.ts (pdfCanvasGeometry 469-513,
// renderPdfPages 523-575, providerSafePng 369-415) in plain JS.
//
// usage: node render.mjs <book.pdf> <outDir> <tag> <dpi> <page>...
//
// Writes <outDir>/<tag>-p<page>.png, <tag>-p<page>.txt (pdfjs text for the local OCR
// comparison) and <tag>-render.json (sizes, timing, ink fraction). Nothing leaves the machine.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

const [, , pdfPath, outDir, tag, dpiArg, ...pageArgs] = process.argv;
const dpi = Number(dpiArg);

// Upstream builds the path from its own file location to <repo>/node_modules/pdfjs-dist
// (pdf-ops.ts:54-56). Under pnpm that folder does not exist, so resolve the package.
// pdfjs checks for a trailing "/" (upstream comment), so add a literal one.
const require = createRequire(import.meta.url);
const standardFontsDir = `${path.join(path.dirname(require.resolve("pdfjs-dist/package.json")), "standard_fonts")}/`;

const MAX_PDF_CANVAS_PIXELS = 16_000_000;
const MAX_PDF_CANVAS_SIDE = 8192;

function pdfCanvasGeometry(baseWidth, baseHeight, dpi) {
  if (![baseWidth, baseHeight].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error("PDF page dimensions must be finite and positive");
  }
  if (!Number.isFinite(dpi) || dpi <= 0 || dpi / 72 === 0) {
    throw new Error("PDF render DPI must be finite and positive");
  }
  let scale = Math.min(
    dpi / 72,
    MAX_PDF_CANVAS_SIDE / baseWidth,
    MAX_PDF_CANVAS_SIDE / baseHeight
  );
  const area = baseWidth * scale * (baseHeight * scale);
  if (area > MAX_PDF_CANVAS_PIXELS) {
    scale *= Math.sqrt(MAX_PDF_CANVAS_PIXELS / area);
  }
  const dimensions = (s) => ({
    height: Math.max(1, Math.ceil(baseHeight * s)),
    width: Math.max(1, Math.ceil(baseWidth * s)),
  });
  const fits = ({ width, height }) =>
    width <= MAX_PDF_CANVAS_SIDE &&
    height <= MAX_PDF_CANVAS_SIDE &&
    width * height <= MAX_PDF_CANVAS_PIXELS;
  if (!fits(dimensions(scale))) {
    let low = 0;
    let high = scale;
    for (let i = 0; i < 64; i++) {
      const mid = low + (high - low) / 2;
      if (fits(dimensions(mid))) low = mid;
      else high = mid;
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

function crc32(buf) {
  let c = ~0;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xed_b8_83_20 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function providerSafePng(png) {
  const SIG_LEN = 8;
  if (
    png.length < SIG_LEN + 12 ||
    png.subarray(0, SIG_LEN).toString("hex") !== "89504e470d0a1a0a"
  ) {
    return png;
  }
  const parts = [];
  let off = SIG_LEN;
  while (off + 12 <= png.length) {
    const len = png.readUInt32BE(off);
    if (off + 12 + len > png.length) break;
    parts.push({
      data: png.subarray(off + 8, off + 8 + len),
      type: png.subarray(off + 4, off + 8).toString("ascii"),
    });
    off += 12 + len;
  }
  const idats = parts.filter((p) => p.type === "IDAT");
  if (idats.length < 2) return png;
  const merged = Buffer.concat(idats.map((p) => p.data));
  let emittedIdat = false;
  const out = [png.subarray(0, SIG_LEN)];
  for (const p of parts) {
    if (p.type !== "IDAT") out.push(chunk(p.type, p.data));
    else if (!emittedIdat) {
      out.push(chunk("IDAT", merged));
      emittedIdat = true;
    }
  }
  return Buffer.concat(out);
}

// Share of pixels darker than mid-grey: 0 means a blank (all-white) page.
function inkFraction(ctx, width, height) {
  const { data } = ctx.getImageData(0, 0, width, height);
  let ink = 0;
  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < 128) ink++;
  }
  return ink / (width * height);
}

fs.mkdirSync(outDir, { recursive: true });
const data = new Uint8Array(fs.readFileSync(path.resolve(pdfPath)));
const loadingTask = pdfjs.getDocument({
  data,
  standardFontDataUrl: standardFontsDir,
  verbosity: 0,
});
const doc = await loadingTask.promise;
const results = [];
try {
  for (const pageNo of pageArgs.map(Number)) {
    if (pageNo < 1 || pageNo > doc.numPages) continue;
    const t0 = performance.now();
    const pg = await doc.getPage(pageNo);
    const base = pg.getViewport({ scale: 1 });
    const geometry = pdfCanvasGeometry(base.width, base.height, dpi);
    const vp = pg.getViewport({ scale: geometry.scale });
    const canvas = createCanvas(geometry.width, geometry.height);
    const ctx = canvas.getContext("2d");
    await pg.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
    const png = providerSafePng(canvas.toBuffer("image/png"));
    const ms = performance.now() - t0;
    const file = path.join(outDir, `${tag}-p${pageNo}.png`);
    fs.writeFileSync(file, png);
    const text = (await pg.getTextContent()).items
      .map((x) => x.str ?? "")
      .join(" ");
    fs.writeFileSync(path.join(outDir, `${tag}-p${pageNo}.txt`), text);
    results.push({
      bytes: png.length,
      file,
      height: geometry.height,
      ink: inkFraction(ctx, geometry.width, geometry.height),
      ms: Math.round(ms),
      page: pageNo,
      width: geometry.width,
    });
  }
} finally {
  await loadingTask.destroy().catch(() => {});
}
fs.writeFileSync(
  path.join(outDir, `${tag}-render.json`),
  JSON.stringify({ dpi, results, standardFontsDir }, null, 1)
);
console.log(JSON.stringify({ dpi, standardFontsDir, tag }));
for (const r of results) {
  console.log(
    `p${r.page} ${r.width}x${r.height} ${(r.bytes / 1024).toFixed(0)} KB ink=${r.ink.toFixed(4)} ${r.ms} ms`
  );
}
