import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { memoryFolders, PdfLibrary } from "../src/index.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

test("outline resolves named and explicit nested destinations and preserves unresolved titles; page labels are defined, never guessed", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "pdf-navigation-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const file = join(home, "navigation.pdf");
  await writeFile(
    file,
    tinyPdf(
      [1, 2, 3].map((n) => ({
        runs: [{ text: `Synthetic chapter ${n}`, x: 72, y: 700 }],
      })),
      true
    )
  );
  const protection = { home, protectedRoots: [join(home, "store")] };
  const folders = memoryFolders();
  await folders.write({ folders: [home] });
  const access = { folders, protection };
  const library = new PdfLibrary({
    protection,
    storeDirectory: join(home, "store"),
  });
  const info = await library.info(file, access);
  assert.deepEqual(
    info.pages.map((p) => p.label),
    ["i", "ii", "1"]
  );
  assert.deepEqual(await library.outline(file, access), [
    { depth: 0, label: "i", page: 1, title: "Introduction" },
    { depth: 1, label: "1", page: 3, title: "Nested chapter" },
    { depth: 0, label: null, page: null, title: "Unresolved" },
  ]);
  const { hits } = await library.search(file, access, "chapter", {
    literal: true,
  });
  assert.deepEqual(
    hits.map((h) => h.label),
    ["i", "ii", "1"]
  );
});
