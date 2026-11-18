import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cp,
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
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { Course } from "@learning-harness/course-builder";
import {
  archiveWebPage,
  openedWeb,
  readArchiveRange,
  TOOL_TEXT_CHARS,
} from "@learning-harness/course-builder";
import { faux } from "@learning-harness/models";
import { openPdfBytes, storedPdf } from "@learning-harness/sources";
import { learningRoot } from "@learning-harness/storage";
import { courseBrief } from "../../../scripts/fixtures/course-attempt.ts";
import {
  courseFixtureDirectory,
  courseFixtureId,
} from "../../../scripts/fixtures/course-fixture.ts";
import { archiveTools } from "../src/archive.ts";
import { CourseCatalog } from "../src/courses.ts";
import { webTools } from "../src/web.ts";
import {
  askArgs,
  labsDirectory,
  pending,
  promptsDirectory,
  send,
  settled,
  startSessions,
} from "./support.ts";

const corruptArchive = /Corrupt archive file/u;
const leavesArchive = /leaves the archive/u;
const digest = (text: string | Uint8Array) =>
  createHash("sha256").update(text).digest("hex");
test("course archive tools resolve only the owning inventory, number ranges, enforce size and verify hashes/containment", async (t) => {
  const labs = await labsDirectory(t);
  const root = join(labs, "../learning");
  await learningRoot(root);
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
  // The general course fixture inventories an illustrative PDF without its
  // bytes/store. Populate it as well as the range-test PDF before listing.
  for (const entry of source.files.filter((item) => item.kind === "pdf")) {
    entry.hash = pdfHash;
    entry.lines = 0;
  }
  source.files.push({
    ...file,
    hash: pdfHash,
    kind: "pdf",
    lines: 0,
    path: "book.pdf",
  });
  const binary = new Uint8Array([0, 1, 2, 3]);
  source.files.push({
    ...file,
    hash: digest(binary),
    kind: "binary",
    lines: 0,
    path: "image.bin",
  });
  await writeFile(join(root, "archive/files", digest(binary)), binary);
  const otherId = "other-1234abcd";
  const otherBody = "Only the other course may read this.\n";
  const other = {
    ...source,
    files: [{ ...file, hash: digest(otherBody), path: "other-course.md" }],
    id: "s-fedcba9876543210fedc",
  };
  await writeFile(join(root, "archive/files", digest(otherBody)), otherBody);
  await mkdir(join(root, "courses", otherId), { recursive: true });
  await writeFile(
    join(root, "courses", otherId, "course.json"),
    JSON.stringify({
      ...course,
      course: otherId,
      sources: [other],
    })
  );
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
  assert.equal(listed.isError, undefined, JSON.stringify(listed));
  assert.ok(JSON.stringify(listed).includes("book.pdf"));
  assert.ok(JSON.stringify(listed).includes(source.id));
  const listing = JSON.parse(
    listed.content[0]?.type === "text" ? listed.content[0].text : ""
  );
  assert.deepEqual(
    listing.files.find((item: { path: string }) => item.path === "book.pdf"),
    {
      kind: "pdf",
      pages: 3,
      path: "book.pdf",
      source: source.id,
    }
  );
  assert.ok(!JSON.stringify(listed).includes("image.bin"));
  assert.ok(!JSON.stringify(listed).includes(other.id));
  assert.ok(!JSON.stringify(listed).includes("other-course.md"));
  assert.ok(
    (await catalog.archiveList(otherId)).some(
      (item) => item.source === other.id
    )
  );
  assert.equal(
    (
      await catalog.archiveRead(otherId, "archive_read", {
        end: 1,
        path: "other-course.md",
        source: other.id,
        start: 1,
      })
    ).text,
    "1|Only the other course may read this."
  );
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
    { ...input, source: "s-unknown" },
    { ...input, source: other.id },
    { ...input, path: "other-course.md" },
    { ...input, path: "other-course.md", source: other.id },
    { ...input, path: "image.bin" },
    { ...input, path: "../../outside.md" },
    { ...input, path: "not-in-any-source.md" },
    { ...input, start: 0 },
    { ...input, end: 1, start: 2 },
    { ...input, end: 1, path: "large.md" },
  ]) {
    const refused: { isError?: boolean } =
      // biome-ignore lint/performance/noAwaitInLoops: Exercise the sequential tool contract in input order.
      await text.execute("bad", range);
    assert.equal(refused.isError, true, JSON.stringify(range));
    if (range.path === "large.md") {
      assert.ok(JSON.stringify(refused).includes(`limit ${TOOL_TEXT_CHARS}`));
    }
  }
  const scripted = faux([
    fauxAssistantMessage(
      [
        fauxToolCall("archive_list", {}),
        ...[
          { ...input, source: other.id },
          { ...input, path: "other-course.md" },
          { ...input, path: "other-course.md", source: other.id },
        ].map((range) => fauxToolCall("archive_read", range)),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const presentation = await sessions.courseLesson(courseFixtureId, "c1-l1");
  assert.ok(presentation);
  const lesson = await sessions.attemptCourseLesson(
    courseFixtureId,
    "c1-l1",
    presentation.courseVersion
  );
  assert.ok(lesson);
  await settled(lesson);
  const results = lesson
    .view()
    .record.entries.filter((entry) => entry.kind === "tool");
  const lessonList = results.find(
    (entry) => entry.message.toolName === "archive_list"
  );
  assert.ok(lessonList && !lessonList.message.isError);
  assert.ok(!JSON.stringify(lessonList.message.content).includes(other.id));
  assert.ok(
    !JSON.stringify(lessonList.message.content).includes("other-course.md")
  );
  const refusedReads = results.filter(
    (entry) => entry.message.toolName === "archive_read"
  );
  assert.equal(refusedReads.length, 3);
  assert.ok(refusedReads.every((entry) => entry.message.isError));
  assert.equal(scripted.remainingResponses(), 0);

  const unknown = await text.execute("unknown", {
    ...input,
    source: "s-unknown",
  });
  assert.ok(JSON.stringify(unknown).includes("source inventory"));
  assert.ok(!JSON.stringify(unknown).includes("archive_list"));
  const store = join(root, "archive/pdf-text", pdfHash, "text.json");
  for (const invalid of ["{}", "{not json", JSON.stringify({ path: root })]) {
    // biome-ignore lint/performance/noAwaitInLoops: Corrupt the store, then read that exact state.
    await writeFile(store, invalid);
    const failed = await pages.execute("invalid-pdf", {
      ...input,
      path: "book.pdf",
    });
    assert.equal(failed.isError, true);
    const message = JSON.stringify(failed.content);
    assert.ok(message.includes(`${source.id}/book.pdf`));
    assert.ok(!message.includes(root));
    assert.ok(!message.includes("text.json"));
  }
  await rm(store);
  const missingPdf = await pages.execute("missing-pdf", {
    ...input,
    path: "book.pdf",
  });
  assert.equal(missingPdf.isError, true);
  assert.ok(
    JSON.stringify(missingPdf.content).includes(`${source.id}/book.pdf`)
  );
  assert.ok(!JSON.stringify(missingPdf.content).includes(root));
  await rm(join(root, "archive/files", digest(large)));
  const missingText = await text.execute("missing-text", {
    ...input,
    end: 1,
    path: "large.md",
  });
  assert.equal(missingText.isError, true);
  assert.ok(
    JSON.stringify(missingText.content).includes(`${source.id}/large.md`)
  );
  assert.ok(!JSON.stringify(missingText.content).includes(root));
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

async function copyFixtureCourse(root: string) {
  await learningRoot(root);
  await cp(
    join(courseFixtureDirectory, "../../archive"),
    join(root, "archive"),
    { recursive: true }
  );
  const directory = join(root, "courses", courseFixtureId);
  await cp(courseFixtureDirectory, directory, { recursive: true });
  return directory;
}

test("a course lesson through Sessions archives fetched pages with its identity and deduplicates a repeat", async (t) => {
  const labs = await labsDirectory(t);
  const root = join(labs, "../learning");
  await copyFixtureCourse(root);
  const page = {
    markdown: "# Further reading\nA mechanism.",
    title: "Further",
    url: "https://example.test/final",
  };
  const requested = "https://example.test/start";
  let fetches = 0;
  const scripted = faux([
    fauxAssistantMessage(fauxToolCall("web_fetch", { url: requested }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxToolCall("web_fetch", { url: requested }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    web: {
      fetch: () => {
        fetches += 1;
        return Promise.resolve(page);
      },
      search: async () => [],
    },
  });
  t.after(() => sessions.close());
  const before = (await readdir(join(root, "archive/web"))).sort();
  const startedAt = Date.now();
  const presentation = await sessions.courseLesson(courseFixtureId, "c1-l1");
  assert.ok(presentation);
  const lesson = await sessions.attemptCourseLesson(
    courseFixtureId,
    "c1-l1",
    presentation.courseVersion
  );
  assert.ok(lesson);
  await settled(lesson);
  const endedAt = Date.now();
  assert.equal(fetches, 2);
  const fetched = lesson
    .view()
    .record.entries.filter((entry) => entry.kind === "tool")
    .filter((entry) => entry.message.toolName === "web_fetch");
  assert.equal(fetched.length, 2);
  assert.ok(fetched.every((entry) => !entry.message.isError));
  const hash = digest(`${page.url}\n${page.markdown}`);
  const path = join(root, "archive/web", hash);
  const metadata = JSON.parse(await readFile(`${path}.json`, "utf8"));
  assert.deepEqual(metadata.found, {
    at: metadata.found.at,
    course: courseFixtureId,
    lesson: "c1-l1",
    session: lesson.id,
  });
  assert.ok(typeof metadata.found.at === "string");
  assert.ok(
    Date.parse(metadata.found.at) >= startedAt &&
      Date.parse(metadata.found.at) <= endedAt
  );
  assert.deepEqual(metadata, {
    found: metadata.found,
    hash,
    openedAt: metadata.found.at,
    requestedUrl: requested,
    title: page.title,
    url: page.url,
    version: 1,
  });
  assert.equal(await readFile(`${path}.md`, "utf8"), page.markdown);
  assert.deepEqual(
    (await readdir(join(root, "archive/web"))).sort(),
    [...before, `${hash}.json`, `${hash}.md`].sort()
  );
  assert.equal(scripted.remainingResponses(), 0);
});

test("a typed-goal session through Sessions fetches successfully without writing archive/web", async (t) => {
  const labs = await labsDirectory(t);
  const page = {
    markdown: "Typed-goal page.",
    title: "Typed",
    url: "https://example.test/typed",
  };
  let fetches = 0;
  const scripted = faux([
    fauxAssistantMessage(fauxToolCall("web_fetch", { url: page.url }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    web: {
      fetch: () => {
        fetches += 1;
        return Promise.resolve(page);
      },
      search: async () => [],
    },
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "typed-web",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "Explain a mechanism.",
  });
  assert.equal(session.view().record.lesson, undefined);
  assert.equal(fetches, 1);
  const fetched = session
    .view()
    .record.entries.filter((entry) => entry.kind === "tool")
    .filter((entry) => entry.message.toolName === "web_fetch");
  assert.equal(fetched.length, 1);
  assert.ok(fetched.every((entry) => !entry.message.isError));
  const archived = await readdir(join(labs, "../learning/archive/web")).catch(
    (error: NodeJS.ErrnoException) => {
      assert.equal(error.code, "ENOENT");
      return [];
    }
  );
  assert.deepEqual(archived, []);
  assert.equal(scripted.remainingResponses(), 0);
});

for (const state of ["missing", "invalid"] as const) {
  test(`a lesson reopens and continues from its immutable packet when course.json is ${state}; archive tools refuse`, async (t) => {
    const labs = await labsDirectory(t);
    const root = join(labs, "../learning");
    const directory = await copyFixtureCourse(root);
    const course = JSON.parse(
      await readFile(join(directory, "course.json"), "utf8")
    ) as Course;
    const [source] = course.sources;
    const file = source?.files.find((item) => item.kind === "text");
    assert.ok(source && file);
    const input = { end: 1, path: file.path, source: source.id, start: 1 };
    const scripted = faux([
      fauxAssistantMessage(fauxToolCall("archive_read", input), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage(
        [
          fauxToolCall("archive_list", {}),
          fauxToolCall("archive_read", input),
          fauxToolCall("archive_pdf", { ...input, path: "book.pdf" }),
        ],
        { stopReason: "toolUse" }
      ),
      (context) => {
        assert.ok(session);
        const packet = session.view().record.lesson;
        assert.ok(packet);
        assert.ok(
          context.messages.some(
            (message) =>
              message.role === "toolResult" &&
              JSON.stringify(message.content).includes(
                "Course archive is unavailable."
              )
          )
        );
        return fauxAssistantMessage(
          fauxToolCall("probe_prepare", courseBrief(packet)),
          { stopReason: "toolUse" }
        );
      },
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
        stopReason: "toolUse",
      }),
    ]);
    let sessions = await startSessions({
      labsDirectory: labs,
      models: scripted.runtime,
      promptsDirectory,
    });
    t.after(() => sessions.close());
    const presentation = await sessions.courseLesson(courseFixtureId, "c1-l1");
    assert.ok(presentation);
    let session = await sessions.attemptCourseLesson(
      courseFixtureId,
      "c1-l1",
      presentation.courseVersion
    );
    assert.ok(session);
    await settled(session);
    const original = session.view().record;
    const packet = original.lesson;
    const savedRead = original.entries.find(
      (entry) =>
        entry.kind === "tool" && entry.message.toolName === "archive_read"
    );
    assert.ok(savedRead?.kind === "tool" && !savedRead.message.isError);
    const [question] = pending(original);
    assert.ok(question);
    const sessionId = session.id;
    await sessions.close();
    if (state === "missing") {
      await rm(join(directory, "course.json"));
    } else {
      await writeFile(join(directory, "course.json"), "{}");
    }
    sessions = await startSessions({
      labsDirectory: labs,
      models: scripted.runtime,
      promptsDirectory,
    });
    session = await sessions.open(sessionId);
    assert.deepEqual(session.view().record.lesson, packet);
    assert.deepEqual(
      session.view().record.entries.find((entry) => entry.id === savedRead.id),
      savedRead
    );
    assert.equal(
      (
        await send(session, "continue-without-course", {
          answer: { kind: "skip" },
          kind: "answer",
          question,
        })
      ).kind,
      "accepted"
    );
    const results = session
      .view()
      .record.entries.filter((entry) => entry.kind === "tool");
    const unavailable = results.filter((entry) => entry.message.isError);
    assert.deepEqual(
      unavailable.map((entry) => entry.message.toolName),
      ["archive_list", "archive_read", "archive_pdf"]
    );
    for (const entry of unavailable) {
      assert.deepEqual(entry.message.content, [
        { text: "Course archive is unavailable.", type: "text" },
      ]);
    }
    assert.ok(
      results.some(
        (entry) =>
          entry.message.toolName === "probe_prepare" && !entry.message.isError
      ),
      "the saved lesson material still supports preparation"
    );
    assert.deepEqual(session.view().record.lesson, packet);
    assert.deepEqual(
      session.view().record.entries.find((entry) => entry.id === savedRead.id),
      savedRead
    );
    assert.equal(scripted.remainingResponses(), 0);
  });
}

test("web archive adapter preserves found metadata and existing hashes; builder ignores found pages", async (t) => {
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
