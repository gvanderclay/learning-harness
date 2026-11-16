import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { archiveSources } from "../src/archive.ts";
import { PDF_SPLIT_TOKENS, unitsFor } from "../src/units.ts";
import { fixture } from "./support.ts";

test("PDF units merge duplicate final pages, recursively split oversized parents, retain openings and block oversized leaves", async (t) => {
  const f = await fixture(t);
  await writeFile(
    join(f.source, "book.pdf"),
    await readFile(new URL("./fixtures/navigation.pdf", import.meta.url))
  );
  const { sources, pdfs } = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  const source = sources[0]!,
    file = source.files.find((entry) => entry.kind === "pdf")!,
    pdf = structuredClone(pdfs.get(file.hash)!);
  pdf.pageCount = 205;
  pdf.pages = Array.from({ length: 205 }, (_, i) => ({
    ...pdf.pages[0]!,
    markdown: "word ".repeat(800),
    number: i + 1,
  }));
  pdf.outline = [
    { depth: 0, label: null, page: 3, title: "Part" },
    { depth: 1, label: null, page: 4, title: "Section" },
    { depth: 2, label: null, page: 5, title: "Chapter A" },
    { depth: 2, label: null, page: 45, title: "Chapter B" },
    { depth: 1, label: null, page: 84, title: "Chapter C" },
    { depth: 0, label: null, page: 85, title: "Long appendix" },
    { depth: 0, label: null, page: 205, title: "About" },
    { depth: 0, label: null, page: 205, title: "Colophon" },
  ];
  const units = unitsFor(source, new Map([[file.hash, pdf]])).filter(
    (u) => u.kind === "pdf"
  );
  assert.equal(PDF_SPLIT_TOKENS, 50_000);
  assert.deepEqual(
    units.map((u) => [u.title, u.start, u.end]),
    [
      ["Front matter", 1, 2],
      ["Part", 3, 3],
      ["Part: Section", 4, 4],
      ["Part: Section: Chapter A", 5, 44],
      ["Part: Section: Chapter B", 45, 83],
      ["Part: Chapter C", 84, 84],
      ["Long appendix, pages 85-104", 85, 104],
      ["Long appendix, pages 105-124", 105, 124],
      ["Long appendix, pages 125-144", 125, 144],
      ["Long appendix, pages 145-164", 145, 164],
      ["Long appendix, pages 165-184", 165, 184],
      ["Long appendix, pages 185-204", 185, 204],
      ["About / Colophon", 205, 205],
    ]
  );
  assert.equal(
    units.reduce((n, u) => n + u.end - u.start + 1, 0),
    205
  );
  pdf.outline = [];
  assert.deepEqual(
    unitsFor(source, new Map([[file.hash, pdf]]))
      .filter((u) => u.kind === "pdf")
      .map((u) => [u.start, u.end]),
    Array.from({ length: 11 }, (_, i) => [
      i * 20 + 1,
      Math.min(205, (i + 1) * 20),
    ])
  );
});
