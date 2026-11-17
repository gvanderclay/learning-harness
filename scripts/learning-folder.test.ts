import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { openPdfBytes, PdfLibrary, storedPdf } from "@learning-harness/sources";
import { learningRoot } from "@learning-harness/storage";
import { archiveSources } from "../packages/course-builder/src/archive.ts";
import { sessionStorage } from "../packages/session/src/storage.ts";
import { tinyPdf } from "../packages/session/test/helpers/tiny-pdf.ts";

test("the tutor uses a builder's shared PDF text without extraction; old Application Support text is a miss", async (t) => {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/shared-pdf-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const labs = join(root, "labs");
  const learning = join(root, "learning");
  const home = join(root, "home");
  const source = join(root, "source");
  await Promise.all([
    mkdir(labs),
    mkdir(home),
    mkdir(source),
    learningRoot(learning),
  ]);
  const bytes = tinyPdf([
    { runs: [{ text: "Shared PDF evidence.", x: 72, y: 700 }] },
  ]);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const sourcePath = join(source, "book.pdf");
  await writeFile(sourcePath, bytes);
  const built = await archiveSources(learning, [source], { home });
  const setup = await sessionStorage(
    labs,
    { learningDirectory: learning },
    home
  );
  assert.equal(setup.storeDirectory, join(learning, "archive/pdf-text"));
  const textPath = join(setup.storeDirectory, hash, "text.json");
  const builderText = await readFile(textPath, "utf8");
  await setup.sources.folders.write({ folders: [source] });
  const library = new PdfLibrary({
    openDocument: () => {
      throw new Error("A builder cache hit must not extract PDF bytes.");
    },
    protection: setup.sources.protection,
    storeDirectory: setup.storeDirectory,
  });
  const evidence = await library.evidence(sourcePath, setup.sources);
  assert.equal(evidence.contentHash, hash);
  assert.deepEqual(evidence.pages, built.pdfs.get(hash)?.pages);
  assert.equal(await readFile(textPath, "utf8"), builderText);
  // The old app store path, spelled here only to prove the tutor ignores it.
  const oldStore = join(
    home,
    "Library/Application Support/dev.learningharness.app/pdf-store"
  );
  await assert.rejects(stat(oldStore), { code: "ENOENT" });

  // Old Application Support text is not a migration source for the tutor.
  await storedPdf(oldStore, hash, bytes, openPdfBytes);
  const oldPath = join(oldStore, hash, "text.json");
  const oldText = await readFile(oldPath, "utf8");
  await rm(textPath);
  let extractions = 0;
  const rebuilt = new PdfLibrary({
    openDocument: (data) => {
      extractions += 1;
      return openPdfBytes(data);
    },
    protection: setup.sources.protection,
    storeDirectory: setup.storeDirectory,
  });
  assert.equal(
    (await rebuilt.evidence(sourcePath, setup.sources)).contentHash,
    hash
  );
  assert.equal(extractions, 1);
  assert.equal(await readFile(oldPath, "utf8"), oldText);
  assert.equal((await stat(textPath)).mode % 0o1000, 0o600);
});
