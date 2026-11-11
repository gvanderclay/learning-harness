import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import {
  memoryFolders,
  PdfLibrary,
  type SourceAccess,
  SourceAccessError,
  sourceTools,
} from "../src/index.ts";
import { documentToMarkdown } from "../src/pdf-markdown.ts";
import { openPdfBytes } from "../src/pdf-ops.ts";
import { directExtract, directSearch } from "./helpers/pdf-direct.ts";
import { scanCounter } from "./helpers/pdf-scan.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

async function fixture(t: TestContext) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "pdf-store-test-")));
  t.after(() => rm(home, { force: true, recursive: true }));
  const allowed = join(home, "allowed");
  const storeDirectory = join(home, "private", "pdf-store");
  await mkdir(allowed);
  const folders = memoryFolders();
  await folders.write({ folders: [allowed] });
  const protection = { home, protectedRoots: [join(home, "private")] };
  const access = { folders, protection };
  const file = join(allowed, "sample.pdf");
  await copyFile(
    join(import.meta.dirname, "fixtures", "sample-3page.pdf"),
    file
  );
  let builds = 0;
  const library = new PdfLibrary({
    openDocument: (data) => {
      builds++;
      return openPdfBytes(data);
    },
    protection,
    storeDirectory,
  });
  const hash = createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
  return {
    access,
    allowed,
    builds: () => builds,
    file,
    hash,
    home,
    library,
    storeDirectory,
  };
}

test("all PDF entry points enforce policy before stat, probe or store IO", async (t) => {
  const f = await fixture(t);
  const outside = join(f.home, "outside.pdf");
  await copyFile(f.file, outside);
  const protectedFile = join(f.home, "private", "secret.pdf");
  await mkdir(join(f.home, "private"));
  await copyFile(f.file, protectedFile);
  const link = join(f.allowed, "escape.pdf");
  await symlink(outside, link);
  for (const file of [outside, protectedFile, link]) {
    for (const run of [
      () => f.library.probe(file, f.access),
      () => f.library.info(file, f.access),
      () => f.library.extract(file, f.access, "all"),
      () => f.library.search(file, f.access, "force"),
      () => f.library.outline(file, f.access),
      () => f.library.render(file, f.access, [1]),
    ]) {
      await assert.rejects(run, SourceAccessError);
    }
  }
  await f.access.folders.write({ folders: [] });
  await assert.rejects(f.library.info(f.file, f.access), SourceAccessError);
  assert.equal(f.builds(), 0);
  await assert.rejects(stat(f.storeDirectory), { code: "ENOENT" });
});

test("regular-file, empty-file, parse errors retain upstream wording in order", async (t) => {
  const f = await fixture(t);
  await assert.rejects(f.library.info(f.allowed, f.access), {
    message: "not a regular file",
  });
  const empty = join(f.allowed, "empty.pdf");
  await writeFile(empty, "");
  await assert.rejects(f.library.probe(empty, f.access), {
    message: "file is empty",
  });
  const bad = join(f.allowed, "bad.pdf");
  await writeFile(bad, "not a pdf");
  await assert.rejects(f.library.info(bad, f.access), /Invalid PDF structure/u);
  await assert.rejects(stat(f.storeDirectory), { code: "ENOENT" });
});

test("store hits skip parsing, including renamed copies and fresh library instances; changes miss", async (t) => {
  const f = await fixture(t);
  const first = await f.library.info(f.file, f.access);
  assert.equal(f.builds(), 1);
  assert.ok(first.pages.every((p) => p.label === null));
  assert.deepEqual(await f.library.outline(f.file, f.access), []);
  await f.library.extract(f.file, f.access, "1,3");
  await f.library.search(f.file, f.access, "force");
  assert.equal(f.builds(), 1);
  const copy = join(f.allowed, "copy.pdf");
  await copyFile(f.file, copy);
  assert.equal((await f.library.info(copy, f.access)).path, copy);
  assert.equal(f.builds(), 1);
  const cold = new PdfLibrary({
    openDocument: () => {
      throw new Error("must not parse");
    },
    protection: f.access.protection,
    storeDirectory: f.storeDirectory,
  });
  await cold.info(copy, f.access);
  await writeFile(
    copy,
    tinyPdf([{ runs: [{ text: "Changed", x: 72, y: 700 }] }])
  );
  assert.equal((await f.library.info(copy, f.access)).page_count, 1);
  assert.equal(f.builds(), 2);
  const entry = join(f.storeDirectory, f.hash, "text.json");
  const json = await readFile(entry, "utf8");
  assert.ok(!json.includes(f.file), "no source path stored");
  assert.equal((await stat(f.storeDirectory)).mode & 0o777, 0o700);
  assert.equal(
    (await stat(join(f.storeDirectory, f.hash))).mode & 0o777,
    0o700
  );
  assert.equal((await stat(entry)).mode & 0o777, 0o600);
});

test("missing, corrupt, wrong-version, wrong-pdfjs and malformed entries rebuild atomically", async (t) => {
  const f = await fixture(t);
  await f.library.info(f.file, f.access);
  const entry = join(f.storeDirectory, f.hash, "text.json");
  const valid = JSON.parse(await readFile(entry, "utf8"));
  for (const bad of [
    "{",
    JSON.stringify({ ...valid, version: 999 }),
    JSON.stringify({ ...valid, pdfjsVersion: "wrong" }),
    JSON.stringify({ ...valid, pages: [{}] }),
    JSON.stringify({
      ...valid,
      outline: [{ depth: 0, label: null, page: 900, title: "bad" }],
    }),
  ]) {
    await writeFile(entry, bad);
    const before = f.builds();
    assert.equal((await f.library.info(f.file, f.access)).page_count, 3);
    assert.equal(f.builds(), before + 1);
    assert.deepEqual(await readdir(join(f.storeDirectory, f.hash)), [
      "text.json",
    ]);
  }
});

// Observe the store's shared-build abort subscription without a production hook.
// Node readFile checks the signal but does not subscribe via addEventListener.
function storeParticipant(t: TestContext) {
  const controller = new AbortController();
  const joined = Promise.withResolvers<void>();
  const { signal } = controller;
  const add = signal.addEventListener.bind(signal);
  t.mock.method(
    signal,
    "addEventListener",
    (...args: Parameters<typeof add>) => {
      add(...args);
      if (args[0] === "abort") {
        joined.resolve();
      }
    }
  );
  return { controller, joined: joined.promise, signal };
}

function gate(t: TestContext) {
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  return {
    enter: async () => {
      reached.resolve();
      await release.promise;
    },
    reached: reached.promise,
    release: release.resolve,
  };
}

// Node's supported mock.method + syncBuiltinESMExports intercept the real IO
// boundaries; no custom store IO seam or experimental module-mock flag is needed.
function restoreFilesystem(t: TestContext) {
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

test("concurrent first calls share one build per hash across library instances", async (t) => {
  const f = await fixture(t);
  const opening = gate(t);
  const first = storeParticipant(t);
  const second = storeParticipant(t);
  let builds = 0;
  const openDocument = async (bytes: Uint8Array) => {
    builds++;
    await opening.enter();
    return openPdfBytes(bytes);
  };
  const options = {
    openDocument,
    protection: f.access.protection,
    storeDirectory: f.storeDirectory,
  };
  const a = new PdfLibrary(options);
  const b = new PdfLibrary(options);
  // Either library may win. Hold the build until both have subscribed to it.
  const results = Promise.all([
    a.info(f.file, f.access, first.signal),
    b.info(f.file, f.access, second.signal),
  ]);
  await Promise.all([opening.reached, first.joined, second.joined]);
  assert.equal(builds, 1);
  opening.release();
  const [left, right] = await results;
  assert.deepEqual(left, right);
  assert.equal(builds, 1);
});

for (const boundary of [
  "before-commit",
  "rename-pending",
  "published",
  "cleanup",
] as const) {
  test(`shared store cancellation at ${boundary} respects the publication commit point`, async (t) => {
    const f = await fixture(t);
    const publication = gate(t);
    const first = storeParticipant(t);
    const second = storeParticipant(t);
    const entry = join(f.storeDirectory, f.hash, "text.json");
    const originalOpen = fs.open;
    const originalRename = fs.rename;
    const originalRemove = fs.rm;
    restoreFilesystem(t);
    if (boundary === "before-commit") {
      t.mock.method(
        fs,
        "open",
        async (...args: Parameters<typeof originalOpen>) => {
          const handle = await originalOpen(...args);
          if (String(args[0]).startsWith(`${entry}.`)) {
            const write = handle.writeFile.bind(handle);
            t.mock.method(
              handle,
              "writeFile",
              async (...writeArgs: Parameters<typeof write>) => {
                await write(...writeArgs);
                await publication.enter();
              }
            );
          }
          return handle;
        }
      );
    } else if (boundary === "cleanup") {
      t.mock.method(
        fs,
        "rm",
        async (...args: Parameters<typeof originalRemove>) => {
          if (String(args[0]).startsWith(`${entry}.`)) {
            await publication.enter();
          }
          await originalRemove(...args);
        }
      );
    } else {
      t.mock.method(
        fs,
        "rename",
        async (...args: Parameters<typeof originalRename>) => {
          if (args[1] === entry && boundary === "rename-pending") {
            await publication.enter();
          }
          await originalRename(...args);
          if (args[1] === entry && boundary === "published") {
            await publication.enter();
          }
        }
      );
    }
    syncBuiltinESMExports();
    const results = Promise.allSettled([
      f.library.info(f.file, f.access, first.signal),
      f.library.info(f.file, f.access, second.signal),
    ]);
    await Promise.all([publication.reached, first.joined, second.joined]);
    assert.equal(f.builds(), 1);
    if (boundary === "before-commit" || boundary === "rename-pending") {
      await assert.rejects(stat(entry), { code: "ENOENT" });
    } else {
      assert.equal(JSON.parse(await readFile(entry, "utf8")).pageCount, 3);
    }
    // One participant cancels; the other must see the same shared build outcome.
    second.controller.abort();
    publication.release();
    const settled = await results;
    if (boundary === "before-commit") {
      for (const result of settled) {
        assert.equal(result.status, "rejected");
        if (result.status === "rejected") {
          assert.equal(result.reason.name, "AbortError");
        }
      }
      await assert.rejects(stat(entry), { code: "ENOENT" });
      assert.deepEqual(await readdir(join(f.storeDirectory, f.hash)), []);
    } else {
      for (const result of settled) {
        assert.equal(result.status, "fulfilled");
        if (result.status === "fulfilled") {
          assert.equal(result.value.page_count, 3);
        }
      }
      assert.equal(JSON.parse(await readFile(entry, "utf8")).pageCount, 3);
      // Cancellation must not delete an entry owned by a successful participant.
      assert.equal((await f.library.info(f.file, f.access)).page_count, 3);
      assert.equal(f.builds(), 1);
    }
  });
}

test("shared cancellation before accepting a cache hit rejects all participants without deleting the entry", async (t) => {
  const f = await fixture(t);
  await f.library.info(f.file, f.access);
  const entry = join(f.storeDirectory, f.hash, "text.json");
  const saved = await readFile(entry, "utf8");
  const reading = gate(t);
  const first = storeParticipant(t);
  const second = storeParticipant(t);
  const originalRead = fs.readFile;
  restoreFilesystem(t);
  t.mock.method(
    fs,
    "readFile",
    async (...args: Parameters<typeof originalRead>) => {
      const result = await originalRead(...args);
      if (args[0] === entry) {
        await reading.enter();
      }
      return result;
    }
  );
  syncBuiltinESMExports();
  const results = Promise.allSettled([
    f.library.info(f.file, f.access, first.signal),
    f.library.info(f.file, f.access, second.signal),
  ]);
  await Promise.all([reading.reached, first.joined, second.joined]);
  first.controller.abort();
  reading.release();
  for (const result of await results) {
    assert.equal(result.status, "rejected");
    if (result.status === "rejected") {
      assert.equal(result.reason.name, "AbortError");
    }
  }
  assert.equal(await readFile(entry, "utf8"), saved);
  assert.equal(f.builds(), 1);
});

test("store must be protected at construction and under each caller's policy", async (t) => {
  const f = await fixture(t);
  assert.throws(
    () =>
      new PdfLibrary({
        protection: f.access.protection,
        storeDirectory: join(f.allowed, "store"),
      }),
    /protected/u
  );
  const weak = {
    ...f.access,
    protection: { home: f.home, protectedRoots: [] },
  };
  await assert.rejects(f.library.info(f.file, weak), /protected/u);
  await f.library.info(f.file, f.access);
  await f.access.folders.write({ folders: [f.home] });
  const entry = join(f.storeDirectory, f.hash, "text.json");
  for (const name of ["read", "grep", "ls", "find"]) {
    const tool = sourceTools(f.access).find(
      (candidate) => candidate.name === name
    )!;
    const result = await tool.execute("test", {
      path: entry,
      pattern: ".",
    } as never);
    assert.equal(result.isError, true, name);
  }
  await assert.rejects(f.library.info(entry, f.access), SourceAccessError);
});

function pdfCalls(library: PdfLibrary, path: string, access: SourceAccess) {
  return [
    () => library.probe(path, access),
    () => library.info(path, access),
    () => library.extract(path, access, "all"),
    () => library.search(path, access, "force"),
    () => library.outline(path, access),
    () => library.render(path, access, [1]),
  ];
}

test("basename-only .env store protection is refused without writes", async (t) => {
  const f = await fixture(t);
  const storeDirectory = join(f.allowed, ".env");
  assert.throws(
    () =>
      new PdfLibrary({
        protection: { home: f.home, protectedRoots: [] },
        storeDirectory,
      }),
    /protected/u
  );
  await assert.rejects(stat(storeDirectory), { code: "ENOENT" });
  assert.equal(f.builds(), 0);
});

test("custom directory-only denial is insufficient store protection", async (t) => {
  const f = await fixture(t);
  const storeDirectory = join(f.allowed, "store");
  assert.throws(
    () =>
      new PdfLibrary({
        protection: {
          denied: (path) => path === storeDirectory,
          home: f.home,
          protectedRoots: [],
        },
        storeDirectory,
      }),
    /protected/u
  );
  await assert.rejects(stat(storeDirectory), { code: "ENOENT" });
  assert.equal(f.builds(), 0);
});

test("every PDF call refuses weaker basename-only or directory-only store protection before IO", async (t) => {
  const f = await fixture(t);
  const storeDirectory = join(f.allowed, ".env");
  const library = new PdfLibrary({
    openDocument: () => {
      assert.fail("a weaker caller must be refused before opening the PDF");
    },
    protection: { home: f.home, protectedRoots: [storeDirectory] },
    storeDirectory,
  });
  for (const protection of [
    { home: f.home, protectedRoots: [] },
    {
      denied: (path: string) => path === storeDirectory,
      home: f.home,
      protectedRoots: [],
    },
  ]) {
    const access = {
      folders: {
        ...f.access.folders,
        read: () => {
          assert.fail(
            "store protection must be checked before reading allowed folders"
          );
        },
      },
      protection,
    };
    for (const run of pdfCalls(library, f.file, access)) {
      await assert.rejects(run, /protected/u);
    }
  }
  await assert.rejects(stat(storeDirectory), { code: "ENOENT" });
});

test("explicit store roots protect descendants from all learner tools and PDF entry points", async (t) => {
  const f = await fixture(t);
  const storeDirectory = join(f.allowed, ".env");
  const protection = { home: f.home, protectedRoots: [storeDirectory] };
  const access = { folders: f.access.folders, protection };
  const library = new PdfLibrary({ protection, storeDirectory });
  await library.info(f.file, access);
  const entry = join(storeDirectory, f.hash, "text.json");
  for (const tool of sourceTools(access)) {
    const result = await tool.execute("test", {
      path: entry,
      pattern: ".",
    } as never);
    assert.equal(result.isError, true, tool.name);
    assert.match(
      JSON.stringify(result.content),
      /protected location/u,
      tool.name
    );
  }
  for (const run of pdfCalls(library, entry, access)) {
    await assert.rejects(run, SourceAccessError);
  }
});

test("explicit symlink roots cover named and canonical store descendants, including missing directories", async (t) => {
  const f = await fixture(t);
  await mkdir(join(f.home, "private"));
  const link = join(f.allowed, "private-link");
  await symlink(join(f.home, "private"), link);
  const storeDirectory = join(link, "new", "store");
  const protection = { home: f.home, protectedRoots: [link] };
  const access = { folders: f.access.folders, protection };
  const library = new PdfLibrary({ protection, storeDirectory });
  await library.info(f.file, access);
  await f.access.folders.write({ folders: [f.home] });
  const canonical = await realpath(storeDirectory);
  for (const directory of [storeDirectory, canonical]) {
    const entry = join(directory, f.hash, "text.json");
    for (const tool of sourceTools(access)) {
      const result = await tool.execute("test", {
        path: entry,
        pattern: ".",
      } as never);
      assert.equal(result.isError, true, tool.name);
      assert.match(
        JSON.stringify(result.content),
        /protected location/u,
        tool.name
      );
    }
    for (const run of pdfCalls(library, entry, access)) {
      await assert.rejects(run, SourceAccessError);
    }
  }
});

test("store containment requires both spellings and respects root boundaries", async (t) => {
  const f = await fixture(t);
  const privateRoot = join(f.home, "private");
  await mkdir(privateRoot);
  const escapingLink = join(privateRoot, "escape");
  await symlink(f.allowed, escapingLink);
  const intoPrivate = join(f.allowed, "private-link");
  await symlink(privateRoot, intoPrivate);
  for (const storeDirectory of [
    join(escapingLink, "store"),
    join(intoPrivate, "store"),
    join(f.home, "private-sibling", "store"),
  ]) {
    assert.throws(
      () => new PdfLibrary({ protection: f.access.protection, storeDirectory }),
      /protected/u
    );
  }
  assert.throws(
    () =>
      new PdfLibrary({
        protection: {
          home: f.home,
          protectedRoots: [join(f.storeDirectory, "child")],
        },
        storeDirectory: f.storeDirectory,
      }),
    /protected/u
  );
});

test("store-served extraction and search equal direct page-local conversion", async (t) => {
  const f = await fixture(t);
  const bytes = new Uint8Array(await readFile(f.file));
  assert.equal(
    await f.library.extract(f.file, f.access, "1,3"),
    await directExtract(bytes.slice(), "1,3")
  );
  for (const query of ["force", "H2O|water", "zymurgy", "\\a"]) {
    const actual = await f.library.search(f.file, f.access, query, {
      contextLines: 1,
    });
    const expected = await directSearch(bytes.slice(), query, {
      contextLines: 1,
    });
    assert.deepEqual(
      { ...actual, hits: actual.hits.map(({ label: _label, ...hit }) => hit) },
      expected
    );
  }
  const opened = await openPdfBytes(bytes);
  try {
    const direct = await documentToMarkdown(opened.doc, [1, 3]);
    assert.equal(
      await f.library.extract(f.file, f.access, "1,3"),
      direct
        .map(
          (p) =>
            `--- Page ${p.number} ---\n${p.kind === "text" ? p.markdown : ""}`
        )
        .join("\n")
    );
    const all = await documentToMarkdown(opened.doc);
    const { hits, pageTexts } = await f.library.search(
      f.file,
      f.access,
      "force",
      { contextLines: 0, literal: true }
    );
    assert.deepEqual(
      [...pageTexts],
      all.map((p) => [p.number, p.kind === "text" ? p.markdown : ""])
    );
    assert.deepEqual(hits, [
      {
        context: ">>> Physics page: force equals mass times acceleration",
        label: null,
        line: 1,
        page: 2,
      },
    ]);
  } finally {
    await opened.task.destroy();
  }
});

test("one build fetches each page, text layer and operator list exactly once", async (t) => {
  const f = await fixture(t);
  const counter = scanCounter();
  const library = new PdfLibrary({
    openDocument: counter.open,
    protection: f.access.protection,
    storeDirectory: f.storeDirectory,
  });
  await library.info(f.file, f.access);
  counter.assertOneWalk();
  await library.info(f.file, f.access);
  await library.extract(f.file, f.access, "all");
  await library.search(f.file, f.access, "force");
  await library.outline(f.file, f.access);
  counter.assertOneWalk();
});

test("render aborts between real pages and destroys its PDF task", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  const visited: number[] = [];
  let destroyed = false;
  const library = new PdfLibrary({
    openDocument: async (data) => {
      const opened = await openPdfBytes(data);
      const getPage = opened.doc.getPage.bind(opened.doc);
      opened.doc.getPage = async (n) => {
        visited.push(n);
        const page = await getPage(n);
        if (n === 1) {
          controller.abort();
        }
        return page;
      };
      const destroy = opened.task.destroy.bind(opened.task);
      opened.task.destroy = async () => {
        destroyed = true;
        await destroy();
      };
      return opened;
    },
    protection: f.access.protection,
    storeDirectory: f.storeDirectory,
  });
  await assert.rejects(
    library.render(f.file, f.access, [1, 2], { dpi: 72 }, controller.signal),
    { name: "AbortError" }
  );
  assert.deepEqual(visited, [1]);
  assert.equal(destroyed, true);
  await assert.rejects(stat(f.storeDirectory), { code: "ENOENT" });
});

test("abort between build pages writes nothing and destroys the PDF", async (t) => {
  const f = await fixture(t);
  const controller = new AbortController();
  let destroyed = false;
  const library = new PdfLibrary({
    openDocument: async (data) => {
      const opened = await openPdfBytes(data);
      const getPage = opened.doc.getPage.bind(opened.doc);
      opened.doc.getPage = async (n) => {
        const page = await getPage(n);
        if (n === 1) {
          controller.abort();
        }
        return page;
      };
      const destroy = opened.task.destroy.bind(opened.task);
      opened.task.destroy = async () => {
        destroyed = true;
        await destroy();
      };
      return opened;
    },
    protection: f.access.protection,
    storeDirectory: f.storeDirectory,
  });
  await assert.rejects(library.info(f.file, f.access, controller.signal), {
    name: "AbortError",
  });
  assert.equal(destroyed, true);
  await assert.rejects(stat(f.storeDirectory), { code: "ENOENT" });
  await f.library.info(f.file, f.access);
});

test("render opens even on store hits, canonical PNG is not blank, and abort stops between pages", async (t) => {
  const f = await fixture(t);
  await f.library.info(f.file, f.access);
  const [page] = await f.library.render(f.file, f.access, [1], { dpi: 72 });
  assert.ok(page);
  assert.equal(f.builds(), 2);
  const img = await loadImage(page.png);
  const canvas = createCanvas(img.width, img.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  const pixels = ctx.getImageData(0, 0, img.width, img.height).data;
  assert.ok(
    pixels.some((value, index) => index % 4 !== 3 && value < 128),
    "actual ink"
  );
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    f.library.render(f.file, f.access, [1, 2], {}, controller.signal),
    { name: "AbortError" }
  );
});
