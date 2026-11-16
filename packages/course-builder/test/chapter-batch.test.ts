import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { AssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { faux, type ModelRuntime } from "@learning-harness/models";
import { CHAPTER_CHECK_CONCURRENCY, runChapter } from "../src/chapter.ts";
import { renderChapter } from "../src/chapter-page.ts";
import type { ChapterDraft, Lesson } from "../src/chapter-schema.ts";
import { call, fixture, planFor } from "./support.ts";

function draftFor(
  build: Awaited<ReturnType<typeof fixture>>["build"],
  count = 2
): ChapterDraft {
  const own = (text: string) => ({ origin: "builder" as const, text });
  const lesson: Lesson = {
    goal: own("Explain the mechanism"),
    goodPerformance: null,
    lab: { reason: "Explanation", type: "none" },
    milestone: { id: "core", origin: "builder" },
    outcomes: [own("Explain it")],
    references: build.units.map((u) => ({
      kind: "named-book-or-course",
      lines: { end: 2, start: 1 },
      path: u.path,
      source: u.source,
    })),
    title: own("Mechanism"),
  };
  return {
    leftOut: [],
    lessons: Array.from({ length: count }, () => structuredClone(lesson)),
  };
}
const verdict = (taught: boolean) =>
  fauxAssistantMessage(
    JSON.stringify({
      lab: { reason: "No lab", showsOutcomes: true },
      outcomes: [
        { reason: taught ? "Explained" : "Unsupported claim", taught },
      ],
    })
  );

test("two rejected lessons use one writer call and only replacements are rechecked", async (t) => {
  const f = await fixture(t);
  f.build.approvedPlan = planFor(f.build);
  const draft = draftFor(f.build, 3);
  const writer = faux([
    call("finish_chapter", draft),
    (context) => {
      assert.match(
        JSON.stringify(context.messages.at(-1)),
        /Unsupported claim/u
      );
      return call("finish_lessons", {
        replacements: [
          {
            lesson: {
              ...draft.lessons[0]!,
              title: { origin: "builder", text: "Repaired one" },
            },
            number: 1,
          },
          {
            lesson: {
              ...draft.lessons[1]!,
              title: { origin: "builder", text: "Repaired two" },
            },
            number: 2,
          },
        ],
      });
    },
  ]);
  const checker = faux([
    verdict(false),
    verdict(false),
    verdict(true),
    verdict(true),
    verdict(true),
  ]);
  const saved = await runChapter({
    ...f,
    chapter: 1,
    chapters: writer.runtime,
    checker: checker.runtime,
    save: () => Promise.resolve(),
  });
  assert.deepEqual(
    saved.lessons.map((l) => l.attempts.length),
    [2, 2, 1]
  );
  assert.deepEqual(
    saved.lessons.map((l) => l.failedCheck),
    [null, null, null]
  );
  assert.equal(f.build.calls.filter((c) => c.run === saved.run).length, 2);
  assert.equal(f.build.calls.length, 7);
  assert.match(
    renderChapter(saved, f.build),
    /Check: accepted after 1 revision\./u
  );
  const transcript = await readFile(
    join(f.root, "courses", f.build.course, `chapter-1-${saved.run}.json`),
    "utf8"
  );
  assert.match(transcript, /Repaired two/u);
});

test("batched replacement numbers and whole-chapter references are validated before rechecking", async (t) => {
  const f = await fixture(t);
  f.build.approvedPlan = planFor(f.build);
  const draft = draftFor(f.build);
  const replacement = (
    number: number,
    lesson = draft.lessons[number - 1]!
  ) => ({ lesson, number });
  const invalid = structuredClone(draft.lessons[0]!);
  invalid.references[0]!.path = "missing.md";
  const writer = faux([
    call("finish_chapter", draft),
    call("finish_lessons", { replacements: [replacement(1), replacement(1)] }),
    (context) => {
      assert.match(JSON.stringify(context.messages.at(-1)), /exactly once/u);
      return call("finish_lessons", {
        replacements: [replacement(1, invalid), replacement(2)],
      });
    },
    (context) => {
      assert.match(JSON.stringify(context.messages.at(-1)), /missing.md/u);
      return call("finish_lessons", {
        replacements: [replacement(1), replacement(2)],
      });
    },
  ]);
  const checker = faux([
    verdict(false),
    verdict(false),
    verdict(true),
    verdict(true),
  ]);
  const saved = await runChapter({
    ...f,
    chapter: 1,
    chapters: writer.runtime,
    checker: checker.runtime,
    save: () => Promise.resolve(),
  });
  assert.equal(checker.remainingResponses(), 0);
  assert.equal(writer.remainingResponses(), 0);
  assert.deepEqual(
    saved.lessons.map((l) => l.attempts.length),
    [2, 2]
  );
});

test("a checker failure mid-batch aborts siblings, settles accounting and starts no later batch", async (t) => {
  const f = await fixture(t);
  f.build.approvedPlan = planFor(f.build);
  const writer = faux([
    call("finish_chapter", draftFor(f.build, CHAPTER_CHECK_CONCURRENCY + 1)),
  ]);
  let started = 0;
  let aborted = 0;
  const checker: ModelRuntime = {
    ...writer.runtime,
    stream: (_model, _context, options) => {
      const stream = new AssistantMessageEventStream();
      started += 1;
      const number = started;
      const finish = (failed: boolean) => {
        const message = failed
          ? fauxAssistantMessage([], {
              errorMessage: "Permanent fixture failure",
              stopReason: "error",
            })
          : fauxAssistantMessage([], { stopReason: "aborted" });
        stream.push({
          error: message,
          reason: message.stopReason as "error" | "aborted",
          type: "error",
        });
        stream.end(message);
      };
      if (number === 2) {
        queueMicrotask(() => finish(true));
      } else {
        options?.signal?.addEventListener(
          "abort",
          () => {
            aborted += 1;
            finish(false);
          },
          { once: true }
        );
      }
      return stream;
    },
  };
  await assert.rejects(
    runChapter({
      ...f,
      chapter: 1,
      chapters: writer.runtime,
      checker,
      save: () => Promise.resolve(),
    }),
    /Permanent fixture failure/u
  );
  assert.equal(started, CHAPTER_CHECK_CONCURRENCY);
  assert.equal(aborted, CHAPTER_CHECK_CONCURRENCY - 1);
});

test("external abort stops every in-flight check and leaves no finished chapter", async (t) => {
  const f = await fixture(t);
  f.build.approvedPlan = planFor(f.build);
  const writer = faux([call("finish_chapter", draftFor(f.build, 5))]);
  const controller = new AbortController();
  let started = 0;
  let aborted = 0;
  const checker: ModelRuntime = {
    ...writer.runtime,
    stream: (_model, _context, options) => {
      const stream = new AssistantMessageEventStream();
      started += 1;
      options?.signal?.addEventListener(
        "abort",
        () => {
          aborted += 1;
          const message = fauxAssistantMessage([], { stopReason: "aborted" });
          stream.push({ error: message, reason: "aborted", type: "error" });
          stream.end(message);
        },
        { once: true }
      );
      if (started === CHAPTER_CHECK_CONCURRENCY) {
        queueMicrotask(() => controller.abort());
      }
      return stream;
    },
  };
  await assert.rejects(
    runChapter({
      ...f,
      chapter: 1,
      chapters: writer.runtime,
      checker,
      save: () => Promise.resolve(),
      signal: controller.signal,
    })
  );
  assert.equal(started, CHAPTER_CHECK_CONCURRENCY);
  assert.equal(aborted, CHAPTER_CHECK_CONCURRENCY);
  const { readdir } = await import("node:fs/promises");
  const files = await readdir(join(f.root, "courses", f.build.course));
  assert.ok(files.some((file) => file.startsWith("chapter-1-")));
  assert.ok(!files.includes("chapters"));
});
