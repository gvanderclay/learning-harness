import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { memoryFolders, PdfLibrary, SourceAccessError } from "../src/index.ts";
import { scanCounter } from "./helpers/pdf-scan.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

test("guarded raw snapshot uses one scan, exact raw sequence, copied labels, and migrates v1", async (t) => {
  const parent = resolve(".scratch/tmp");
  await mkdir(parent, { recursive: true });
  const home = await mkdtemp(join(parent, "snapshot-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const file = join(home, "source.pdf");
  await writeFile(
    file,
    tinyPdf(
      [
        {
          runs: [
            { text: "Raw first", x: 72, y: 700 },
            { text: "second line", x: 72, y: 680 },
          ],
        },
        {},
        { runs: [{ text: "Last", x: 72, y: 700 }] },
      ],
      true
    )
  );
  const storeDirectory = join(home, "private");
  const protection = { home, protectedRoots: [storeDirectory] };
  const folders = memoryFolders();
  await folders.write({ folders: [home] });
  const access = { folders, protection };
  const counter = scanCounter();
  const library = new PdfLibrary({
    openDocument: counter.open,
    protection,
    storeDirectory,
  });
  const first = await library.snapshot(file, access);
  counter.assertOneWalk();
  assert.equal(
    first.contentHash,
    createHash("sha256")
      .update(await readFile(file))
      .digest("hex")
  );
  assert.deepEqual(first.pages, [
    { label: "i", number: 1, rawText: "Raw first second line" },
    { label: "ii", number: 2, rawText: "" },
    { label: "1", number: 3, rawText: "Last" },
  ]);
  const second = await library.snapshot(file, access);
  assert.notEqual(first.pages, second.pages);
  counter.assertOneWalk();
  const entry = join(storeDirectory, first.contentHash, "text.json");
  const old = JSON.parse(await readFile(entry, "utf8"));
  old.version = 1;
  for (const page of old.pages) {
    page.rawText = undefined;
  }
  await writeFile(entry, JSON.stringify(old));
  const migrated = await library.snapshot(file, access);
  assert.deepEqual(migrated, first);
  assert.equal(counter.counts.opens, 2);
  await folders.write({ folders: [] });
  await assert.rejects(library.snapshot(file, access), SourceAccessError);
});
