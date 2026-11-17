import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { openPdfBytes, storedPdf } from "@learning-harness/sources";
import { archiveSources, loadPdf } from "../src/archive.ts";
import { loadBuild, prepareBuild } from "../src/index.ts";
import { sha256 } from "../src/storage.ts";
import { executeRead } from "../src/tools.ts";
import { headingsOf, sizeOf, unitsFor } from "../src/units.ts";
import { fixture, models, NO_WEB } from "./support.ts";

test("copy imports shared noise/sensitive rules, skips credentials and hidden folders, reuses hashes", async (t) => {
  const f = await fixture(t);
  await Promise.all(
    [".hidden", ".git", "node_modules", "safe"].map((name) =>
      mkdir(join(f.source, name))
    )
  );
  await Promise.all(
    [
      ".env",
      ".env.sample",
      "credentials.json",
      "private.key",
      "Thumbs.db",
      ".gitignore",
    ].map((name) => writeFile(join(f.source, name), "secret"))
  );
  await writeFile(join(f.source, ".hidden", "inside.md"), "hidden");
  await writeFile(
    join(f.source, "safe", "duplicate.txt"),
    await readFile(join(f.source, "topic.md"))
  );
  const result = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  const [source] = result.sources;
  assert.ok(source);
  assert.equal(source.copied, 0);
  assert.equal(source.reused, 3);
  assert.equal((await readdir(join(f.root, "archive/files"))).length, 2);
  assert.deepEqual(
    source.files.map((file) => file.path),
    ["README.md", "safe/duplicate.txt", "topic.md"]
  );
  assert.equal(source.skipped.length, 9);
  assert.ok(
    source.skipped.some(
      (item) => item.path === ".env.sample" && item.reason.includes("sensitive")
    )
  );
  assert.ok(
    source.skipped.some(
      (item) => item.path === "node_modules" && item.reason.includes("vendor")
    )
  );
});

test("links leaving the supplied folder, cycles, broken links and hidden-target links are recorded, internal links work", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.directory, "outside.md"), "Never copy me.");
  await mkdir(join(f.source, ".hidden"));
  await writeFile(join(f.source, ".hidden", "private.md"), "Hidden content.");
  await Promise.all([
    symlink(join(f.directory, "outside.md"), join(f.source, "escape.md")),
    symlink(join(f.source, "topic.md"), join(f.source, "inside.md")),
    symlink(f.source, join(f.source, "cycle")),
    symlink(join(f.source, "missing"), join(f.source, "broken")),
    symlink(
      join(f.source, ".hidden", "private.md"),
      join(f.source, "hidden-link.md")
    ),
  ]);
  const { sources } = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  const [source] = sources;
  assert.ok(source);
  assert.ok(source.files.some((file) => file.path === "inside.md"));
  assert.ok(
    !source.files.some((file) =>
      ["escape.md", "hidden-link.md"].includes(file.path)
    )
  );
  assert.match(JSON.stringify(source.skipped), /leaves the given folder/u);
  assert.match(JSON.stringify(source.skipped), /symlink cycle/u);
  assert.match(JSON.stringify(source.skipped), /broken symlink/u);
});

test("archive folders and files are private, old modes repaired and corrupt files refused", async (t) => {
  const f = await fixture(t);
  const [source] = f.build.sources;
  const file = source?.files[0];
  assert.ok(file);
  assert.equal(
    (await stat(join(f.root, "archive/files", file.hash))).mode & 0o777,
    0o600
  );
  assert.equal(
    (await stat(join(f.root, "courses", f.build.course))).mode & 0o777,
    0o700
  );
  await chmod(join(f.root, "archive/files"), 0o755);
  await chmod(join(f.root, "archive/files", file.hash), 0);
  await archiveSources(f.root, [f.source], { home: f.directory });
  assert.equal((await stat(join(f.root, "archive/files"))).mode & 0o777, 0o700);
  assert.equal(
    (await stat(join(f.root, "archive/files", file.hash))).mode & 0o777,
    0o600
  );
  await writeFile(join(f.root, "archive/files", file.hash), "Corrupt");
  await assert.rejects(
    archiveSources(f.root, [f.source], { home: f.directory }),
    /Corrupt archive/u
  );
});

test("builder archive-tool errors name inventory entries, never host paths or a nonexistent archive_list tool", async (t) => {
  const f = await fixture(t);
  const [source] = f.build.sources;
  const [file] = source?.files ?? [];
  assert.ok(source && file);
  const context = {
    ...f,
    opened: new Set<string>(),
    pages: new Map(),
    searches: [],
    web: NO_WEB,
  };
  const input = { end: 1, path: file.path, source: source.id, start: 1 };
  await assert.rejects(
    executeRead(context, "archive_read", { ...input, source: "unknown" }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes("source inventory"));
      assert.ok(!error.message.includes("archive_list"));
      return true;
    }
  );
  await rm(join(f.root, "archive/files", file.hash));
  await assert.rejects(
    executeRead(context, "archive_read", input),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(`${source.id}/${file.path}`));
      assert.ok(!error.message.includes(f.directory));
      return true;
    }
  );
  const bytes = await readFile(
    new URL("./fixtures/navigation.pdf", import.meta.url)
  );
  const hash = sha256(bytes);
  const pdf = { ...file, hash, kind: "pdf" as const, path: "book.pdf" };
  source.files.push(pdf);
  await writeFile(join(f.root, "archive/files", hash), bytes);
  await mkdir(join(f.root, "archive/pdf-text", hash), { recursive: true });
  const store = join(f.root, "archive/pdf-text", hash, "text.json");
  for (const invalid of [
    "{}",
    "{not JSON",
    JSON.stringify({ host: f.directory }),
  ]) {
    await writeFile(store, invalid);
    await assert.rejects(
      executeRead(context, "archive_pdf", { ...input, path: pdf.path }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(error.message.includes(`${source.id}/book.pdf`));
        assert.ok(!error.message.includes(f.directory));
        assert.ok(!error.message.includes("text.json"));
        return true;
      }
    );
  }
  assert.deepEqual(
    f.build.reads,
    [],
    "failed reads never become build evidence"
  );
});

test("headings include ranges and setext, ignore fenced code of either kind, sizes use chars/4", () => {
  const text =
    "# Title\n\n````typescript\n# Fake\n```\n## Still fake\n````\n## Real\nBody\n~~~\n# Also fake\n~~~\nNext\n----\nend";
  assert.deepEqual(
    headingsOf(text).map(({ title, start, end }) => ({ end, start, title })),
    [
      { end: 15, start: 1, title: "Title" },
      { end: 12, start: 8, title: "Real" },
      { end: 15, start: 13, title: "Next" },
    ]
  );
  assert.deepEqual(sizeOf("one two\nthree"), {
    bytes: 13,
    tokens: 4,
    words: 3,
  });
});

test("PDF text in the builder archive is reused without parsing PDF bytes", async (t) => {
  const f = await fixture(t);
  const data = await readFile(
    new URL("./fixtures/navigation.pdf", import.meta.url)
  );
  const hash = sha256(data);
  const entry = await storedPdf(
    join(f.directory, "entry-store"),
    hash,
    new Uint8Array(data),
    openPdfBytes
  );
  const invalidBytes = Buffer.from("%PDF-intentionally-not-parseable");
  const otherHash = sha256(invalidBytes);
  await mkdir(join(f.root, "archive/pdf-text", otherHash), { recursive: true });
  await writeFile(
    join(f.root, "archive/pdf-text", otherHash, "text.json"),
    JSON.stringify(entry)
  );
  await writeFile(join(f.source, "book.pdf"), invalidBytes);
  const result = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  assert.equal(result.sources[0]?.pdfReused, 1);
  assert.deepEqual(
    await loadPdf(join(f.root, "archive/pdf-text", otherHash, "text.json")),
    entry
  );
  const units = unitsFor(result.sources[0]!, result.pdfs).filter(
    (unit) => unit.kind === "pdf"
  );
  assert.deepEqual(
    units.map((unit) => [unit.title, unit.start, unit.end]),
    [["Introduction", 1, 3]]
  );
  const noOutline = structuredClone(entry);
  noOutline.outline = [];
  noOutline.pageCount = 45;
  noOutline.pages = Array.from({ length: 45 }, (_, index) => ({
    ...structuredClone(entry.pages[0]!),
    number: index + 1,
  }));
  const blocks = unitsFor(
    result.sources[0]!,
    new Map([[otherHash, noOutline]])
  ).filter((unit) => unit.kind === "pdf");
  assert.deepEqual(
    blocks.map((unit) => [unit.start, unit.end]),
    [
      [1, 20],
      [21, 40],
      [41, 45],
    ]
  );
  await writeFile(
    join(f.root, "archive/pdf-text", otherHash, "text.json"),
    JSON.stringify({ ...entry, version: 0 })
  );
  await assert.rejects(
    archiveSources(f.root, [f.source], { home: f.directory }),
    /unsupported PDF/u
  );
});

test("uncached PDFs use the lower-level byte store; build resume keeps the immutable copy after original changes", async (t) => {
  const f = await fixture(t);
  await writeFile(
    join(f.source, "book.pdf"),
    await readFile(new URL("./fixtures/navigation.pdf", import.meta.url))
  );
  const result = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  assert.equal(result.pdfs.size, 1);
  assert.equal(result.sources[0]?.pdfReused, 0);
  const readme = join(f.source, "README.md");
  await writeFile(readme, "# Changed");
  const resumed = await prepareBuild({
    goal: f.build.goal,
    home: f.directory,
    models,
    originals: [f.source, f.source],
    root: f.root,
  });
  assert.equal(resumed.course, f.build.course);
  assert.deepEqual(resumed.units, f.build.units);
  const path = join(f.root, "courses", resumed.course, "build.json");
  await writeFile(path, JSON.stringify({ ...resumed, version: 9 }));
  await assert.rejects(
    loadBuild(f.root, resumed.course),
    /Unsupported version/u
  );
});
