import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cp,
  mkdir,
  readdir,
  readFile,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Course } from "@learning-harness/course-builder";
import {
  archiveWebPage,
  openedWeb,
  readArchiveRange,
  TOOL_TEXT_CHARS,
} from "@learning-harness/course-builder";
import { openPdfBytes, storedPdf } from "@learning-harness/sources";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "../../../scripts/fixtures/course-fixture.ts";
import { archiveTools } from "../src/archive.ts";
import { CourseCatalog } from "../src/courses.ts";
import { webTools } from "../src/web.ts";
import { labsDirectory } from "./support.ts";

const corruptArchive = /Corrupt archive file/u;
const leavesArchive = /leaves the archive/u;
const digest = (text: string | Uint8Array) =>
  createHash("sha256").update(text).digest("hex");
test("course archive tools resolve only the owning inventory, number ranges, enforce size and verify hashes/containment", async (t) => {
  const labs = await labsDirectory(t);
  const root = join(labs, "../learning");
  await cp(
    join(courseFixtureDirectory, "../../archive"),
    join(root, "archive"),
    { recursive: true }
  );
  const directory = join(root, "courses", courseFixtureId);
  await mkdir(directory, { recursive: true });
  const course = JSON.parse(
    await readFile(join(courseFixtureDirectory, "course.json"), "utf8")
  ) as Course;
  const [source] = course.sources;
  assert.ok(source);
  const [file] = source.files;
  assert.ok(file);
  const pdf = await readFile(
    new URL("../../sources/test/fixtures/sample-3page.pdf", import.meta.url)
  );
  const pdfHash = digest(pdf);
  await writeFile(join(root, "archive/files", pdfHash), pdf);
  await storedPdf(
    join(root, "archive/pdf-text"),
    pdfHash,
    new Uint8Array(pdf),
    openPdfBytes
  );
  source.files.push({ ...file, hash: pdfHash, kind: "pdf", path: "book.pdf" });
  const large = "x".repeat(TOOL_TEXT_CHARS + 1);
  source.files.push({
    ...file,
    hash: digest(large),
    lines: 1,
    path: "large.md",
  });
  await writeFile(join(root, "archive/files", digest(large)), large);
  await writeFile(join(directory, "course.json"), JSON.stringify(course));
  const catalog = new CourseCatalog(root);
  const tools = archiveTools({
    list: () => catalog.archiveList(courseFixtureId),
    read: (name, range) => catalog.archiveRead(courseFixtureId, name, range),
  });
  const [list, text, pages] = tools;
  assert.ok(list && text && pages);
  const listed = await list.execute("list", {});
  assert.equal(listed.isError, undefined);
  assert.ok(JSON.stringify(listed).includes("book.pdf"));
  assert.ok(JSON.stringify(listed).includes(source.id));
  const input = { end: 2, path: file.path, source: source.id, start: 1 };
  const read = await text.execute("text", input);
  assert.ok(!read.isError);
  const body = await readFile(join(root, "archive/files", file.hash), "utf8");
  assert.equal(
    read.content[0]?.type === "text" && read.content[0].text,
    body
      .split("\n")
      .slice(0, 2)
      .map((line, i) => `${i + 1}|${line}`)
      .join("\n")
  );
  const pageRead = await pages.execute("pages", {
    ...input,
    end: 3,
    path: "book.pdf",
    start: 2,
  });
  assert.ok(!pageRead.isError);
  assert.ok(JSON.stringify(pageRead).includes("--- Page 2 (label null) ---"));
  assert.ok(JSON.stringify(pageRead).includes("--- Page 3 (label null) ---"));
  for (const range of [
    { ...input, source: "s-other-course" },
    { ...input, path: "../../outside.md" },
    { ...input, path: "not-in-any-source.md" },
    { ...input, start: 0 },
    { ...input, end: 1, start: 2 },
    { ...input, end: 1, path: "large.md" },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: Exercise the sequential tool contract in input order.
    const refused = await text.execute("bad", range);
    assert.equal(refused.isError, true, JSON.stringify(range));
    if (range.path === "large.md") {
      assert.ok(JSON.stringify(refused).includes(`limit ${TOOL_TEXT_CHARS}`));
    }
  }
  const other = {
    ...source,
    files: [{ ...file, path: "other-course.md" }],
    id: "s-other-course",
  };
  assert.equal(
    (
      await text.execute("other", {
        ...input,
        path: other.files[0]?.path,
        source: other.id,
      })
    ).isError,
    true
  );
  await writeFile(join(root, "archive/files", file.hash), "corrupted");
  await assert.rejects(
    readArchiveRange(root, course.sources, "archive_read", input),
    corruptArchive
  );
  const external = join(labs, "outside.txt");
  await writeFile(external, body);
  // Even a matching hash must not permit an archive symlink to reach outside the archive.
  const linkFile = { ...file, hash: digest(`${body} `) };
  await writeFile(external, `${body} `);
  await symlink(external, join(root, "archive/files", linkFile.hash));
  await assert.rejects(
    readArchiveRange(
      root,
      [{ ...source, files: [linkFile] }],
      "archive_read",
      input
    ),
    leavesArchive
  );
});

test("course web fetch saves builder-format found pages once; typed fetch saves none; builds ignore found pages", async (t) => {
  const labs = await labsDirectory(t);
  const root = join(labs, "../learning");
  const page = {
    markdown: "# Further reading\nA mechanism.",
    title: "Further",
    url: "https://example.test/final",
  };
  const requested = "https://example.test/start";
  const found = {
    at: "2026-11-17T00:00:00.000Z",
    course: courseFixtureId,
    lesson: "c1-l1",
    session: "session",
  };
  const client = { fetch: async () => page, search: async () => [] };
  const notes: unknown[] = [];
  const tools = webTools(client, {
    failed: (error) => notes.push(error),
    save: (url, result) => archiveWebPage(root, url, result, found),
  });
  const fetch = tools.find((tool) => tool.name === "web_fetch");
  assert.ok(fetch);
  assert.equal(
    (await fetch.execute("first", { url: requested })).isError,
    false
  );
  const hash = digest(`${page.url}\n${page.markdown}`);
  const path = join(root, "archive/web", hash);
  const first = await readFile(`${path}.json`, "utf8");
  const info = await stat(`${path}.json`);
  assert.deepEqual(JSON.parse(first), {
    found,
    hash,
    openedAt: found.at,
    requestedUrl: requested,
    title: page.title,
    url: page.url,
    version: 1,
  });
  assert.equal(await readFile(`${path}.md`, "utf8"), page.markdown);
  assert.equal(
    (await fetch.execute("again", { url: requested })).isError,
    false
  );
  assert.equal(await readFile(`${path}.json`, "utf8"), first);
  assert.equal((await stat(`${path}.json`)).mtimeMs, info.mtimeMs);
  assert.deepEqual(
    (await readdir(join(root, "archive/web"))).sort(),
    [`${hash}.json`, `${hash}.md`].sort()
  );
  assert.equal(
    (await openedWeb(root, { opened: [requested, page.url] })).size,
    0,
    "a found page never replaces a build's own opened snapshot, even at the same URL"
  );
  assert.deepEqual(notes, []);
  const before = await readdir(join(root, "archive/web"));
  const typedFetch = webTools({
    ...client,
    fetch: async () => ({ ...page, markdown: "Changed typed-only page" }),
  }).find((tool) => tool.name === "web_fetch");
  assert.ok(typedFetch);
  assert.equal(
    (await typedFetch.execute("typed", { url: requested })).isError,
    false
  );
  assert.deepEqual(await readdir(join(root, "archive/web")), before);
  // Opening through the builder itself is distinct from implicitly reusing a lesson-found page.
  await archiveWebPage(root, requested, page);
  assert.equal((await openedWeb(root, { opened: [] })).size, 0);
  assert.equal(
    (await openedWeb(root, { opened: [requested] })).get(requested),
    page.markdown
  );
  const builderSaved = await readFile(`${path}.json`, "utf8");
  await fetch.execute("already-in-builder", { url: requested });
  assert.equal(await readFile(`${path}.json`, "utf8"), builderSaved);
});

test("failed archive writes leave successful fetch output intact and log privately", async () => {
  const page = {
    markdown: "Page text",
    title: "Page",
    url: "https://example.test/",
  };
  const notes: unknown[] = [];
  const fetch = webTools(
    { fetch: async () => page, search: async () => [] },
    {
      failed: (error) => notes.push(error),
      save: () => Promise.reject(new Error("fixture archive failure")),
    }
  ).find((tool) => tool.name === "web_fetch");
  assert.ok(fetch);
  const result = await fetch.execute("fetch", { url: page.url });
  assert.equal(result.isError, false);
  assert.ok(JSON.stringify(result).includes(page.markdown));
  assert.equal(notes.length, 1);
  assert.equal(String(notes[0]), "Error: fixture archive failure");
});
