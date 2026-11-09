// Step 0 item 4 helper: write a one-page PDF with vector shapes and no text layer,
// so the live call sends no book content and only the image can answer the question.
// Page: 3 red squares and 2 blue triangles. usage: node make-test-pdf.mjs <out.pdf>
import fs from "node:fs";

const content = [
  "1 0 0 rg",
  "80 600 90 90 re f",
  "260 420 90 90 re f",
  "440 160 90 90 re f",
  "0 0 1 rg",
  "100 200 m 200 200 l 150 300 l f",
  "380 600 m 500 600 l 440 700 l f",
].join("\n");
const objects = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << >> >>",
  `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
];
let pdf = "%PDF-1.4\n";
const offsets = [];
objects.forEach((body, i) => {
  offsets.push(pdf.length);
  pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
});
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
fs.writeFileSync(process.argv[2], pdf, "latin1");
