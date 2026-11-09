// Copied from LearnHarness 713377f tests/helpers/tiny-pdf.ts (AGPL-3.0).
/** Hand-built PDFs for the pdf-markdown tests: every run is placed Helvetica text, so each test
 * states the exact page layout it means (positions, sizes, stream order, hidden scanner text). */
export interface Run {
  /** Render mode 3: the hidden text layer a scanner lays over its page image. */
  invisible?: boolean;
  /** Turned 90°, like an arXiv margin stamp. */
  rotated?: boolean;
  size?: number;
  text: string;
  x: number;
  y: number;
}

export interface TinyPage {
  /** A full-page picture: ordinary XObject, stencil mask, or inline bitmap. */
  image?: boolean | "mask" | "inline";
  runs?: Run[];
}

const WIDTH = 612;
const HEIGHT = 792;
// WinAnsiEncoding bytes for the punctuation the tests use.
const WIN_ANSI: Record<string, number> = {
  "–": 0x96,
  "—": 0x97,
  "’": 0x92,
  "•": 0x95,
};

function pdfString(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = WIN_ANSI[ch] ?? ch.charCodeAt(0);
    if (code > 0xff) {
      throw new Error(`tiny-pdf cannot encode ${ch}`);
    }
    out +=
      ch === "(" || ch === ")" || ch === "\\"
        ? `\\${ch}`
        : String.fromCharCode(code);
  }
  return `(${out})`;
}

function content(page: TinyPage): string {
  const ops: string[] = [];
  if (page.image === "inline") {
    ops.push(
      `q ${WIDTH} 0 0 ${HEIGHT} 0 0 cm BI /W 2 /H 2 /CS /G /BPC 8 ID \x80\x40\x40\x80 EI Q`
    );
  } else if (page.image) {
    ops.push(
      `q ${WIDTH} 0 0 ${HEIGHT} 0 0 cm /${page.image === "mask" ? "Mask" : "Im1"} Do Q`
    );
  }
  for (const run of page.runs ?? []) {
    const matrix = run.rotated
      ? `0 1 -1 0 ${run.x} ${run.y}`
      : `1 0 0 1 ${run.x} ${run.y}`;
    ops.push(
      `BT /F1 ${run.size ?? 10} Tf ${run.invisible ? 3 : 0} Tr ${matrix} Tm ${pdfString(run.text)} Tj ET`
    );
  }
  return ops.join("\n");
}

// "~" maps to U+0014, a control character real fonts emit for stretchy math glyphs (math-for-ml).
const TO_UNICODE =
  "/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Tiny def /CMapType 2 def\n" +
  "1 begincodespacerange <00> <FF> endcodespacerange\n1 beginbfchar <7E> <0014> endbfchar\n" +
  "endcmap CMapName currentdict /CMap defineresource pop end end";

export function tinyPdf(
  pages: readonly TinyPage[],
  navigation = false
): Uint8Array<ArrayBuffer> {
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(" ")}] >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode 5 0 R >>",
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\x80\nendstream",
    `<< /Length ${TO_UNICODE.length} >>\nstream\n${TO_UNICODE}\nendstream`,
  ];
  const maskId = 6 + pages.length * 2;
  for (const [i, page] of pages.entries()) {
    const stream = content(page);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 4 0 R /Mask ${maskId} 0 R >> >> /Contents ${7 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
    );
  }
  // Two distinct stencil rows avoid pdfjs's solid-color-mask fast path.
  objects.push(
    "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ImageMask true /BitsPerComponent 1 /Length 2 >>\nstream\n\x80\x40\nendstream"
  );
  // Synthetic navigation fixture: named destination, nested explicit reference,
  // unresolved destination, then roman/arabic page labels. No external content.
  if (navigation) {
    const root = objects.length + 1;
    objects[0] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${root} 0 R /Dests << /intro [6 0 R /Fit] >> /PageLabels << /Nums [0 << /S /r >> 2 << /S /D >>] >> >>`;
    objects.push(
      `<< /Type /Outlines /First ${root + 1} 0 R /Last ${root + 3} 0 R /Count 3 >>`,
      `<< /Title (Introduction) /Parent ${root} 0 R /Dest (intro) /First ${root + 2} 0 R /Last ${root + 2} 0 R /Count 1 /Next ${root + 3} 0 R >>`,
      `<< /Title (Nested chapter) /Parent ${root + 1} 0 R /Dest [10 0 R /Fit] >>`,
      `<< /Title (Unresolved) /Parent ${root} 0 R /Prev ${root + 1} 0 R /Dest (missing) >>`
    );
  }
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(pdf, (ch) => ch.charCodeAt(0));
}
