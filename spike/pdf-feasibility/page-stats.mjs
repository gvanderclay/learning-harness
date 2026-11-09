// Step 0 item 2 helper: per-page triage numbers used to choose pages to render.
// Prints only numbers and flags, never book text.
//
// usage: node page-stats.mjs <book.pdf> <out.tsv>
//
// Columns: page, text length, image XObjects (upstream pdf_info's signal),
// path-construction ops (vector drawings), math density (upstream pdf-ops.ts:85-104
// ranges), and whether the page carries a "Figure N-N" or "Table N-N" caption.
import fs from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

const [, , pdfPath, outPath] = process.argv;

function mathDensity(text) {
  let mathChars = 0;
  for (const c of text) {
    const code = c.codePointAt(0);
    if (
      (code >= 0x22_00 && code <= 0x22_ff) ||
      (code >= 0x21_00 && code <= 0x21_4f) ||
      (code >= 0x21_90 && code <= 0x21_ff) ||
      (code >= 0x27_c0 && code <= 0x27_ef) ||
      (code >= 0x29_80 && code <= 0x29_ff) ||
      (code >= 0x2a_00 && code <= 0x2a_ff) ||
      (code >= 0x03_70 && code <= 0x03_ff) ||
      (code >= 0x1_d4_00 && code <= 0x1_d7_ff) ||
      "∫∑∏√∂∇∞≈≠≤≥±×÷∈∉⊂⊃∪∩∧∨¬∀∃∅".includes(c)
    ) {
      mathChars++;
    }
  }
  return mathChars / Math.max(text.length, 1);
}

const doc = await pdfjs.getDocument({
  data: new Uint8Array(fs.readFileSync(pdfPath)),
  isEvalSupported: false,
  verbosity: 0,
}).promise;
const rows = ["page\tlen\timages\tpaths\tmath\tfigure\ttable"];
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i);
  const text = (await page.getTextContent()).items
    .map((x) => x.str ?? "")
    .join(" ");
  const ops = await page.getOperatorList();
  let images = 0;
  let paths = 0;
  for (const fn of ops.fnArray) {
    if (fn === pdfjs.OPS.paintImageXObject) images++;
    if (fn === pdfjs.OPS.constructPath) paths++;
  }
  rows.push(
    [
      i,
      text.length,
      images,
      paths,
      mathDensity(text).toFixed(4),
      /Figure \d+-\d+\./.test(text) ? 1 : 0,
      /Table \d+-\d+\./.test(text) ? 1 : 0,
    ].join("\t")
  );
}
fs.writeFileSync(outPath, `${rows.join("\n")}\n`);
console.log(pdfPath.split("/").pop(), doc.numPages, "pages");
