import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { memoryFolders, PdfLibrary } from "../src/index.ts";
import { documentToMarkdown } from "../src/pdf-markdown.ts";
import { openPdfBytes } from "../src/pdf-ops.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

test("converter provenance distinguishes generated prefixes from source punctuation, escape ambiguity and reordered titles without changing copied Markdown", async (t) => {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const home = await mkdtemp(resolve(".scratch/tmp/provenance-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const file = join(home, "source.pdf");
  const bytes = tinyPdf([
    {
      runs: [
        { text: "Body is first in raw item order.", x: 72, y: 600 },
        { size: 20, text: "Last raw title", x: 72, y: 720 },
      ],
    },
    { runs: [{ text: "# Literal source.", x: 72, y: 700 }] },
    { runs: [{ text: "\\# Literal source.", x: 72, y: 700 }] },
    { runs: [{ text: "- # List source.", x: 72, y: 700 }] },
    { runs: [{ text: "-", x: 72, y: 700 }] },
    {},
    { image: true },
  ]);
  await writeFile(file, bytes);
  const protection = { home, protectedRoots: [join(home, "private")] };
  const folders = memoryFolders();
  await folders.write({ folders: [home] });
  const access = { folders, protection };
  let opens = 0;
  const library = new PdfLibrary({
    openDocument: (data) => {
      opens++;
      return openPdfBytes(data);
    },
    protection,
    storeDirectory: join(home, "private"),
  });
  const doc = await library.evidence(file, access);
  assert.deepEqual(
    doc.pages.map((p) => p.sourceStart),
    [2, 1, 0, 3, 0, null, null]
  );
  assert.deepEqual(
    doc.pages.map((p) => p.markdown),
    [
      "# Last raw title\n\nBody is first in raw item order.",
      "\\# Literal source.",
      "\\# Literal source.",
      "- \\# List source.",
      "-",
      "",
      "",
    ]
  );
  assert.match(
    doc.pages[0]?.rawText ?? "",
    /^Body is first in raw item order\./
  );
  assert.match(doc.extractionVersion, /^raw-items-v2\/pdfjs-/);
  const direct = await openPdfBytes(bytes.slice());
  try {
    const pages = await documentToMarkdown(direct.doc);
    assert.deepEqual(
      pages,
      doc.pages.map((p) =>
        p.kind === "text"
          ? { kind: p.kind, markdown: p.markdown, number: p.number }
          : { kind: p.kind, number: p.number }
      )
    );
  } finally {
    await direct.task.destroy();
  }
  assert.equal(opens, 1);
  assert.deepEqual(await library.evidence(file, access), doc);
  assert.equal(opens, 1, "valid provenance survives cache reuse");

  const cache = join(home, "private", doc.contentHash, "text.json");
  const current = JSON.parse(await readFile(cache, "utf8"));
  assert.equal(current.version, 3);
  const old = structuredClone(current);
  old.version = 2;
  for (const page of old.pages) {
    page.sourceStart = undefined;
  }
  await writeFile(cache, JSON.stringify(old));
  assert.deepEqual(await library.evidence(file, access), doc);
  assert.equal(opens, 2);
  for (const bad of [
    -1,
    1.5,
    doc.pages[0]!.markdown.length,
    0,
    null,
    undefined,
    "2",
    false,
  ]) {
    const broken = structuredClone(current);
    broken.pages[0].sourceStart = bad;
    await writeFile(cache, JSON.stringify(broken));
    const previousOpens: number = opens;
    assert.deepEqual(await library.evidence(file, access), doc);
    assert.equal(opens, previousOpens + 1);
  }
  const broken = structuredClone(current);
  broken.pages[5].sourceStart = 0;
  await writeFile(cache, JSON.stringify(broken));
  const before = opens;
  assert.deepEqual(await library.evidence(file, access), doc);
  assert.equal(opens, before + 1);
});
