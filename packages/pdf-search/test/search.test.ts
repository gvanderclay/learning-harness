import assert from "node:assert/strict";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import {
  memoryFolders,
  PdfLibrary,
  SourceAccessError,
} from "@learning-harness/sources";
import {
  DOCUMENT_PREFIX,
  type EmbeddingEngine,
  QUERY_PREFIX,
} from "../src/embedding.ts";
import { PdfSemanticSearch } from "../src/index.ts";
import { vectorPath } from "../src/vector-store.ts";
import { blankPdf } from "./helpers/blank-pdf.ts";

const vector = (x: number, y = 0) =>
  Array.from({ length: 768 }, (_, i) => [x, y][i] ?? 0);
async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const home = await mkdtemp(resolve(".scratch/tmp/search-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const source = join(home, "source.pdf");
  await copyFile(
    resolve("packages/sources/test/fixtures/sample-3page.pdf"),
    source
  );
  const storeDirectory = join(home, "private", "text"),
    modelDirectory = join(home, "private", "models");
  const protection = { home, protectedRoots: [join(home, "private")] };
  const folders = memoryFolders();
  await folders.write({ folders: [home] });
  const access = { folders, protection };
  const calls: string[] = [];
  let disposed = 0;
  const engine: EmbeddingEngine = {
    calculateInputLength: () => 10,
    dispose: async () => {
      disposed += 1;
    },
    embed: async (text) => {
      calls.push(text);
      return text.startsWith(QUERY_PREFIX) ? vector(1) : vector(0, 3);
    },
  };
  const options = {
    embedding: engine,
    modelDirectory,
    protection,
    storeDirectory,
  };
  const search = new PdfSemanticSearch(options);
  t.after(() => search.dispose());
  return {
    access,
    calls,
    disposed: () => disposed,
    home,
    options,
    search,
    source,
  };
}
test("v2 text-store migration adds provenance but preserves raw extraction identity and semantic vector cache bytes", async (t) => {
  const f = await fixture(t);
  const library = new PdfLibrary(f.options);
  const before = await f.search.prepare(f.source, f.access);
  const raw = await library.snapshot(f.source, f.access);
  assert.match(raw.extractionVersion, /^raw-items-v2\/pdfjs-/u);
  const directory = join(f.options.storeDirectory, before.contentHash);
  const artifact = (await readdir(directory)).find((name) =>
    name.startsWith("vectors-")
  );
  assert.ok(artifact);
  const vectorFile = join(directory, artifact);
  const vectorBytes = await readFile(vectorFile, "utf8");
  const textFile = join(directory, "text.json");
  const old = JSON.parse(await readFile(textFile, "utf8"));
  old.version = 2;
  for (const page of old.pages) {
    page.sourceStart = undefined;
  }
  await writeFile(textFile, JSON.stringify(old));
  const rebuilt = await f.search.prepare(f.source, f.access);
  assert.equal(rebuilt.cacheHit, true);
  assert.deepEqual(await library.snapshot(f.source, f.access), raw);
  assert.equal(await readFile(vectorFile, "utf8"), vectorBytes);
  assert.equal(JSON.parse(await readFile(textFile, "utf8")).version, 3);
  assert.equal(
    f.calls.filter((text) => text.startsWith(DOCUMENT_PREFIX)).length,
    1
  );
});

test("textless PDF returns no-text without consent/download/native action", async (t) => {
  const f = await fixture(t);
  await writeFile(f.source, blankPdf());
  const search = new PdfSemanticSearch({
    ...f.options,
    consent: async () => assert.fail("no text requires no model consent"),
    embedding: undefined,
    fetcher: async () => assert.fail("network forbidden"),
  });
  t.after(() => search.dispose());
  const result = await search.search(f.source, f.access, "q", 10);
  assert.equal(result.status, "no-text");
  assert.equal(result.passageCount, 0);
  assert.deepEqual(result.hits, []);
  assert.equal(result.weakMatch, false);
  assert.match(result.notice ?? "", /no extractable text/u);
  assert.equal(f.calls.length, 0);
});
test("changed PDF bytes invalidate the index without filename-derived identity", async (t) => {
  const f = await fixture(t);
  const first = await f.search.prepare(f.source, f.access);
  await writeFile(
    f.source,
    Buffer.concat([
      await readFile(f.source),
      Buffer.from("\\n%changed bytes\\n"),
    ])
  );
  const second = await f.search.prepare(f.source, f.access);
  assert.notEqual(second.contentHash, first.contentHash);
  assert.equal(second.cacheHit, false);
  assert.equal(f.calls.filter((x) => x.startsWith(DOCUMENT_PREFIX)).length, 2);
});
test("per-hash and vector-file symlink escapes fail before any embedding/consent", async (t) => {
  const f = await fixture(t);
  const library = new PdfLibrary(f.options);
  const snapshot = await library.snapshot(f.source, f.access);
  const target = join(f.home, "not-protected");
  await mkdir(target);
  const artifact = vectorPath(f.options.storeDirectory, snapshot);
  await writeFile(join(target, "vectors.json"), "{}");
  await symlink(join(target, "vectors.json"), artifact);
  await assert.rejects(
    f.search.search(f.source, f.access, "q", 1),
    /protected/u
  );
  assert.equal(f.calls.length, 0);
  await rm(artifact);
  const hashDir = join(f.options.storeDirectory, snapshot.contentHash);
  await rm(join(hashDir, "text.json"));
  await rm(hashDir, { recursive: true });
  await symlink(target, hashDir);
  await assert.rejects(
    f.search.search(f.source, f.access, "q", 1),
    /protected/u
  );
  assert.equal(f.calls.length, 0);
});
test("cosine normalized, stable ties, top-k, labels, weak hint removes none; warm only queries", async (t) => {
  const f = await fixture(t);
  const cold = await f.search.search(f.source, f.access, "question", 10);
  assert.equal(cold.hits.length, 1); // three short pages join into one exact passage
  assert.equal(cold.weakMatch, true);
  assert.equal(cold.status, "ok");
  assert.equal(cold.hits[0]?.score, 0);
  assert.deepEqual(cold.hits[0]?.labels, [
    { label: null, page: 1 },
    { label: null, page: 2 },
    { label: null, page: 3 },
  ]);
  assert.equal(cold.cacheHit, false);
  assert.equal(f.calls.filter((x) => x.startsWith(DOCUMENT_PREFIX)).length, 1);
  const warm = await f.search.search(f.source, f.access, "question", 10);
  assert.deepEqual(warm.hits, cold.hits);
  assert.equal(warm.cacheHit, true);
  assert.equal(f.calls.filter((x) => x.startsWith(DOCUMENT_PREFIX)).length, 1);
  assert.equal(f.calls.filter((x) => x.startsWith(QUERY_PREFIX)).length, 2);
  assert.equal(
    warm.hits.length,
    Math.min(10, warm.passageCount),
    "none of results removed"
  );
  const copy = join(f.home, "renamed.pdf");
  await copyFile(f.source, copy);
  assert.equal((await f.search.prepare(copy, f.access)).cacheHit, true);
  const first = await f.search.prepare(f.source, f.access);
  const hashDir = join(f.options.storeDirectory, first.contentHash);
  const files = await readdir(hashDir);
  const artifact = files.find((x) => x.startsWith("vectors-"));
  assert.ok(artifact);
  assert.equal((await stat(join(hashDir, artifact))).mode & 0o777, 0o600);
  const saved = JSON.parse(await readFile(join(hashDir, artifact), "utf8"));
  for (const change of [
    { ...saved, schema: 999 },
    { ...saved, identity: "wrong revision/chunker" },
    { ...saved, vectors: [] },
    { ...saved, vectors: [vector(0)] },
    { ...saved, vectors: [[null]] },
    { ...saved, checksum: "bad" },
  ]) {
    await writeFile(join(hashDir, artifact), JSON.stringify(change));
    assert.equal((await f.search.prepare(f.source, f.access)).cacheHit, false);
  }
  assert.equal(
    await readFile(join(hashDir, "text.json"), "utf8").then(
      (x) => JSON.parse(x).version
    ),
    3
  );
});
test("policy refusal/revocation/protected aliases happen before embedding, consent, native or vector IO", async (t) => {
  const f = await fixture(t);
  let prompted = 0,
    fetched = 0;
  const search = new PdfSemanticSearch({
    ...f.options,
    consent: async () => {
      prompted += 1;
      return false;
    },
    embedding: undefined,
    fetcher: async () => {
      fetched += 1;
      throw new Error("network forbidden");
    },
  });
  t.after(() => search.dispose());
  await f.search.search(f.source, f.access, "q", 2);
  const before = f.calls.length;
  await f.access.folders.write({ folders: [] });
  await assert.rejects(
    f.search.search(f.source, f.access, "q", 2),
    SourceAccessError
  );
  await assert.rejects(
    search.search(f.source, f.access, "q", 2),
    SourceAccessError
  );
  assert.equal(f.calls.length, before);
  assert.equal(prompted, 0);
  assert.equal(fetched, 0);
  const weak = {
    ...f.access,
    protection: { home: f.home, protectedRoots: [] },
  };
  await assert.rejects(search.search(f.source, weak, "q", 2), /protected/u);
  assert.throws(
    () =>
      new PdfSemanticSearch({
        ...f.options,
        modelDirectory: join(f.home, "unprotected"),
      }),
    /protected/u
  );
  await f.access.folders.write({ folders: [f.home] });
  await mkdir(f.options.modelDirectory, { recursive: true });
  const link = join(f.home, "private-link");
  await symlink(f.options.modelDirectory, link);
  await assert.rejects(
    search.search(link, f.access, "q", 2),
    SourceAccessError
  );
});
test("model subtree protection refuses basename/predicate and escaping symlinks before work", async (t) => {
  const f = await fixture(t);
  const modelDirectory = join(f.home, ".env");
  for (const protection of [
    f.options.protection,
    {
      ...f.options.protection,
      denied: (path: string) => path === modelDirectory,
    },
    {
      home: f.home,
      protectedRoots: [f.options.storeDirectory, join(modelDirectory, "child")],
    },
  ]) {
    assert.throws(
      () => new PdfSemanticSearch({ ...f.options, modelDirectory, protection }),
      /protected/u
    );
  }
  const escapingLink = join(f.home, "private", "escape");
  await mkdir(join(f.home, "private"), { recursive: true });
  await symlink(f.home, escapingLink);
  assert.throws(
    () =>
      new PdfSemanticSearch({
        ...f.options,
        modelDirectory: join(escapingLink, "models"),
      }),
    /protected/u
  );
  assert.equal(f.calls.length, 0);
});
test("query/top-k validation and disposed lifecycle", async (t) => {
  const f = await fixture(t);
  for (const [query, k] of [
    ["", 1],
    ["   ", 1],
    ["q", 0],
    ["q", 101],
    ["q", 1.5],
    ["q", Number.NaN],
  ] as const) {
    await assert.rejects(
      f.search.search(f.source, f.access, query, k),
      /query|top-k/u
    );
  }
  assert.equal(f.calls.length, 0);
  await f.search.dispose();
  assert.equal(f.disposed(), 1);
  await assert.rejects(
    f.search.search(f.source, f.access, "q", 1),
    /disposed/u
  );
});
test("concurrent first builds share document work; dispose waits for in-flight native work", async (t) => {
  const f = await fixture(t);
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  let docs = 0,
    disposed = 0;
  const engine = {
    calculateInputLength: () => 10,
    dispose: async () => {
      disposed += 1;
    },
    embed: async (text: string) => {
      if (text.startsWith(DOCUMENT_PREFIX)) {
        docs += 1;
        entered.resolve();
        await release.promise;
      }
      return vector(1);
    },
  };
  const search = new PdfSemanticSearch({ ...f.options, embedding: engine });
  const a = search.search(f.source, f.access, "a", 1);
  const b = search.search(f.source, f.access, "b", 1);
  await entered.promise;
  const closing = search.dispose();
  assert.equal(disposed, 0);
  release.resolve();
  const results = await Promise.all([a, b]);
  await closing;
  assert.equal(docs, 1);
  assert.equal(disposed, 1);
  assert.deepEqual(results[0]?.hits, results[1]?.hits);
});
