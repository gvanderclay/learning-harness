import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { faux } from "@learning-harness/models";
import { archiveSources, loadPdf } from "../src/archive.ts";
import type { ChapterImages } from "../src/chapter-images.ts";
import {
  CHAPTER_IMAGE_MAX_BYTES,
  CHAPTER_IMAGES_PER_REQUEST,
  chapterImages,
  imageParts,
} from "../src/chapter-images.ts";
import { chapterMaterial } from "../src/chapter-material.ts";
import type { Lesson } from "../src/chapter-schema.ts";
import { unitsFor } from "../src/units.ts";
import { fixture } from "./support.ts";

test("image-count pages use the existing native renderer and travel as labelled image content; text-only models get explicit omissions", async (t) => {
  const f = await fixture(t);
  await writeFile(
    join(f.source, "book.pdf"),
    await readFile(new URL("./fixtures/navigation.pdf", import.meta.url))
  );
  const archived = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  f.build.sources = archived.sources;
  f.build.units = unitsFor(archived.sources[0]!, archived.pdfs);
  const unit = f.build.units.find((u) => u.kind === "pdf")!;
  const file = archived.sources[0]!.files.find(
    (candidate) => candidate.kind === "pdf"
  )!;
  const path = join(f.root, "archive/pdf-text", file.hash, "text.json");
  const entry = await loadPdf(path);
  // Synthetic triage flag exercises delivery using an existing real PDF, without a personal fixture.
  entry.pages[1]!.image_count = 1;
  await writeFile(path, JSON.stringify(entry));
  const material = await chapterMaterial(f.root, f.build, [unit.id]);
  assert.deepEqual([...material.files[0]!.imagePages], [2]);
  const base = faux([]).runtime;
  const vision = {
    ...base,
    model: { ...base.model, input: ["text", "image"] as ("text" | "image")[] },
  };
  const textOnly = {
    ...base,
    model: { ...base.model, input: ["text"] as "text"[] },
  };
  const images = await chapterImages(f.root, f.build, material, [
    vision,
    textOnly,
  ]);
  assert.equal(images.images.size, 1);
  const parts = imageParts(images, vision, "writer", "fixture");
  assert.deepEqual(
    parts.map((part) => part.type),
    ["text", "image"]
  );
  assert.match(JSON.stringify(parts[0]), /book.pdf/u);
  assert.equal(images.coverage.pages[0]!.writer, "supplied");
  const lesson = {
    references: [
      { pages: { end: 2, start: 2 }, path: unit.path, source: unit.source },
    ],
  } as Lesson;
  assert.equal(
    imageParts(images, textOnly, "checker", "fixture", lesson).some(
      (part) => part.type === "image"
    ),
    false
  );
  assert.match(images.coverage.pages[0]!.checker, /text input only/u);
  const unrelated = {
    references: [
      { pages: { end: 1, start: 1 }, path: unit.path, source: unit.source },
    ],
  } as Lesson;
  assert.deepEqual(
    imageParts(images, vision, "checker", "fixture", unrelated),
    []
  );
  const seen = imageParts(images, vision, "checker", "fixture", lesson);
  assert.equal(seen.filter((part) => part.type === "image").length, 1);
});

test("image size, count and catalogue limits leave explicit text-only omissions", () => {
  const base = faux([]).runtime;
  const runtime = {
    ...base,
    model: {
      ...base.model,
      input: ["text", "image"] as ("text" | "image")[],
      inputLimits: { images: { maxPerRequest: 1 } },
    },
  };
  const pages: ChapterImages["coverage"]["pages"] = Array.from(
    { length: CHAPTER_IMAGES_PER_REQUEST + 1 },
    (_, i) => ({
      bytes: i === 0 ? CHAPTER_IMAGE_MAX_BYTES + 1 : 3,
      checker: "not referenced",
      page: i + 1,
      path: "book.pdf",
      source: "source",
      writer: "not supplied",
    })
  );
  const prepared: ChapterImages = {
    coverage: {
      dpi: 100,
      maxBytes: CHAPTER_IMAGE_MAX_BYTES,
      maxPerRequest: CHAPTER_IMAGES_PER_REQUEST,
      pages,
    },
    images: new Map(
      pages.map((page) => [
        page,
        { data: "png", mimeType: "image/png", type: "image" },
      ])
    ),
  };
  const parts = imageParts(prepared, runtime, "writer", "fixture");
  assert.equal(parts.filter((part) => part.type === "image").length, 1);
  assert.equal(pages[0]!.writer, "image-size limit");
  assert.equal(pages[1]!.writer, "supplied");
  assert.ok(
    pages.slice(2).every((page) => page.writer === "images-per-request limit")
  );
  const uncapped = { ...runtime, model: { ...runtime.model, inputLimits: {} } };
  pages[0]!.bytes = 3;
  assert.equal(
    imageParts(prepared, uncapped, "writer", "fixture").filter(
      (part) => part.type === "image"
    ).length,
    CHAPTER_IMAGES_PER_REQUEST
  );
});
