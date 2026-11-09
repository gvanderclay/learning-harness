// Step 0 item 2 helper: word recall of local OCR against pdfjs's text layer, per page.
// usage: node legibility.mjs <page.png>...   (expects <page>.txt and <page>.png.ocr.txt)
// Prints numbers only.
import fs from "node:fs";

const words = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 3);
for (const png of process.argv.slice(2)) {
  const ref = words(fs.readFileSync(png.replace(/\.png$/, ".txt"), "utf8"));
  const ocr = new Set(words(fs.readFileSync(`${png}.ocr.txt`, "utf8")));
  const found = ref.filter((w) => ocr.has(w)).length;
  console.log(
    `${png.split("/").pop()}\tpdfjs words ${ref.length}\tOCR recall ${(found / Math.max(ref.length, 1)).toFixed(3)}`
  );
}
