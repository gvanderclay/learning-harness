import assert from "node:assert/strict";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { getCurrentTools } from "@earendil-works/pi-ai/utils/transcript";
import {
  CredentialFileStore,
  faux,
  ModelSettings,
} from "@learning-harness/models";
import { archiveSources } from "../src/archive.ts";
import { chapterMaterial, chapterProblems } from "../src/chapter-material.ts";
import { renderChapter } from "../src/chapter-page.ts";
import {
  type ChapterDraft,
  ChapterSchema,
  type Lesson,
} from "../src/chapter-schema.ts";
import { estimateCost } from "../src/cost.ts";
import { buildChapter, loadBuild } from "../src/index.ts";
import { courseModels, DEFAULT_MODELS } from "../src/models.ts";
import { BuildSchema } from "../src/schema.ts";
import { renderStop, stopSections } from "../src/stop.ts";
import { readJson, writeJson } from "../src/storage.ts";
import { unitsFor } from "../src/units.ts";
import { call, fixture, planFor } from "./support.ts";

const own = (text: string) => ({ origin: "builder" as const, text });
async function approved(t: Parameters<typeof fixture>[0]) {
  const f = await fixture(t);
  f.build.plan = planFor(f.build);
  f.build.approvedPlan = structuredClone(f.build.plan);
  f.build.stage = "approved";
  f.build.estimate = estimateCost(f.build, f.build.plan);
  f.build.stopText = renderStop(f.build).replace(/^Answer: $/gmu, "Answer: ok");
  await writeJson(
    join(f.root, "courses", f.build.course, "build.json"),
    BuildSchema,
    f.build
  );
  await writeFile(
    join(f.root, "courses", f.build.course, "stop.md"),
    f.build.stopText
  );
  return f;
}
function draftFor(
  build: Awaited<ReturnType<typeof fixture>>["build"]
): ChapterDraft {
  const lesson: Lesson = {
    goal: own("Explain the mechanism and its tradeoff."),
    goodPerformance: null,
    lab: {
      build: "A small model of the mechanism.",
      continues: null,
      from: "The builder's application of the source mechanism.",
      measure: "Observe its behavior with and without the mechanism.",
      origin: "builder",
      outcomes: [1],
      type: "lab",
    },
    milestone: { id: "core", origin: "builder" },
    outcomes: [own("Explain the mechanism and its tradeoff.")],
    references: build.units.map((u) => ({
      kind: "named-book-or-course",
      lines: { end: 2, start: 1 },
      path: u.path,
      source: u.source,
    })),
    title: own("A mechanism"),
  };
  return { leftOut: [], lessons: [lesson] };
}
const verdict = (taught = true) =>
  fauxAssistantMessage(
    JSON.stringify({
      lab: {
        reason: "The measured comparison shows the named ability.",
        showsOutcomes: true,
      },
      outcomes: [
        {
          reason: taught
            ? "The text explains both."
            : "The cited passage names but does not explain the tradeoff.",
          taught,
        },
      ],
    })
  );
const fail = () => {
  throw new Error("No model may be resolved.");
};

test("bad references and unaccounted units go back with named problems before any checker call; save and repeated run are model-free", async (t) => {
  const f = await approved(t);
  const good = draftFor(f.build);
  const bad = structuredClone(good);
  bad.lessons[0]!.references[0] = {
    ...bad.lessons[0]!.references[0]!,
    lines: { end: 999, start: 1 },
  };
  const missing = structuredClone(good);
  missing.lessons[0]!.references.pop();
  const writer = faux([
    (context) => {
      assert.match(JSON.stringify(context.messages), /1\|# Topic/u);
      assert.match(
        JSON.stringify(context.messages),
        /2\|A mechanism and its tradeoff/u
      );
      return call("finish_chapter", bad);
    },
    (context) => {
      assert.match(
        JSON.stringify(context.messages.at(-1)),
        /nonexistent or invalid pages\/lines/u
      );
      return call("finish_chapter", missing);
    },
    (context) => {
      assert.match(
        JSON.stringify(context.messages.at(-1)),
        /neither referenced by a lesson nor left out with a reason/u
      );
      return call("finish_chapter", good);
    },
  ]);
  const checker = faux([
    (context) => {
      assert.deepEqual(getCurrentTools(context.messages), []);
      assert.match(
        JSON.stringify(context.messages),
        /A mechanism and its tradeoff/u
      );
      return verdict();
    },
  ]);
  const result = await buildChapter({
    ...f,
    chapter: 1,
    chapters: () => Promise.resolve(writer.runtime),
    checker: () => Promise.resolve(checker.runtime),
  });
  assert.match(result.message, /Chapter 1 built/u);
  const path = join(f.root, "courses", f.build.course, "chapters/1.json");
  const saved = await readJson(path, ChapterSchema);
  assert.equal(saved.lessons[0]?.failedCheck, null);
  assert.equal(saved.version, 1);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await loadBuild(f.root, f.build.course)).calls.length, 4);
  assert.equal(
    (await loadBuild(f.root, f.build.course)).chapters?.[0]?.run,
    saved.run
  );
  assert.equal(writer.remainingResponses(), 0);
  assert.equal(checker.remainingResponses(), 0);
  const again = await buildChapter({
    ...f,
    chapter: 1,
    chapters: fail,
    checker: fail,
  });
  assert.match(again.message, /already finished.*No model calls.*--again/u);
  const redo = faux([call("finish_chapter", good)]);
  await buildChapter({
    ...f,
    again: true,
    chapter: 1,
    chapters: () => Promise.resolve(redo.runtime),
    checker: () => Promise.resolve(faux([verdict()]).runtime),
  });
  assert.notEqual((await readJson(path, ChapterSchema)).run, saved.run);
});

test("a rejected lesson gets exactly two revisions then stays marked failed with all verdicts and readable reasons", async (t) => {
  const f = await approved(t);
  const draft = draftFor(f.build);
  const lesson = structuredClone(draft.lessons[0]!);
  lesson.title = own("Changed mechanism");
  const writer = faux([
    call("finish_chapter", draft),
    (context) => {
      assert.match(
        JSON.stringify(context.messages.at(-1)),
        /does not explain the tradeoff/u
      );
      return call("finish_lessons", { replacements: [{ lesson, number: 1 }] });
    },
    call("finish_lessons", { replacements: [{ lesson, number: 1 }] }),
  ]);
  const checker = faux([verdict(false), verdict(false), verdict(false)]);
  await buildChapter({
    ...f,
    chapter: 1,
    chapters: () => Promise.resolve(writer.runtime),
    checker: () => Promise.resolve(checker.runtime),
  });
  const path = join(f.root, "courses", f.build.course, "chapters/1");
  const saved = await readJson(`${path}.json`, ChapterSchema);
  assert.equal(saved.lessons[0]?.attempts.length, 3);
  assert.match(
    saved.lessons[0]?.failedCheck ?? "",
    /Outcome 1:.*does not explain/u
  );
  const page = await readFile(`${path}.md`, "utf8");
  assert.match(page, /### Failed check/u);
  assert.match(page, /Kept after two revisions/u);
  assert.equal(writer.remainingResponses(), 0);
  assert.equal(checker.remainingResponses(), 0);
  const directory = join(f.root, "courses", f.build.course);
  const transcriptName = (await readdir(directory)).find((name) =>
    name.startsWith("chapter-1-")
  )!;
  const transcript = JSON.parse(
    await readFile(join(directory, transcriptName), "utf8")
  );
  const initial = transcript.messages.find(
    (message: { role: string; content?: { type: string; name?: string }[] }) =>
      message.role === "assistant" &&
      message.content?.some(
        (block) => block.type === "toolCall" && block.name === "finish_chapter"
      )
  );
  assert.equal(
    initial.content[0].arguments.lessons[0].title.text,
    "A mechanism"
  );
  assert.equal(saved.lessons[0]?.lesson.title.text, "Changed mechanism");
});

test("chapter selection refuses unapproved, changed approvals and nonexistent chapters before runtime resolution", async (t) => {
  const f = await approved(t);
  const input = { ...f, chapter: 1, chapters: fail, checker: fail };
  f.build.stage = "stopped";
  await assert.rejects(buildChapter(input), /not approved/u);
  f.build.stage = "approved";
  await assert.rejects(
    buildChapter({ ...input, chapter: 2 }),
    /not in the approved plan/u
  );
  const path = join(f.root, "courses", f.build.course, "stop.md");
  await writeFile(path, f.build.stopText!.replace("Answer: ok", "Answer: "));
  await assert.rejects(buildChapter(input), /approved stop file has changed/u);
});

test("references are restricted to delivered chapter material, blank-only ranges refuse, PDF pages are delivered in full", async (t) => {
  const f = await approved(t);
  const draft = draftFor(f.build);
  const material = await chapterMaterial(f.root, f.build, [
    f.build.units[0]!.id,
  ]);
  assert.match(
    chapterProblems(draft, f.build, material).join(),
    /not opened in this build/u
  );
  const blank = structuredClone(draft);
  blank.lessons[0]!.references = [
    {
      kind: "named-book-or-course",
      lines: { end: 4, start: 4 },
      path: "README.md",
      source: f.build.sources[0]!.id,
    },
  ];
  assert.match(
    chapterProblems(blank, f.build, material).join(),
    /contains no text/u
  );
  await writeFile(
    join(f.source, "book.pdf"),
    await readFile(new URL("./fixtures/navigation.pdf", import.meta.url))
  );
  const archive = await archiveSources(f.root, [f.source], {
    home: f.directory,
  });
  f.build.sources = archive.sources;
  f.build.units = unitsFor(archive.sources[0]!, archive.pdfs);
  const pdfUnit = f.build.units.find((u) => u.kind === "pdf")!;
  const pdfMaterial = await chapterMaterial(f.root, f.build, [pdfUnit.id]);
  const pdfDraft = draftFor(f.build);
  pdfDraft.lessons[0]!.references = [
    {
      kind: "named-book-or-course",
      pages: { end: 3, start: 1 },
      path: pdfUnit.path,
      source: pdfUnit.source,
    },
  ];
  assert.deepEqual(chapterProblems(pdfDraft, f.build, pdfMaterial), []);
  assert.equal(pdfMaterial.files[0]?.positions.size, 3);
  assert.ok(pdfMaterial.files[0]?.positions.get(2)?.trim());
});

test("rendered chapter has no internal ids, names source and own work, milestone sentence, lab, omissions, separated numbers and unpriced cost", async (t) => {
  const f = await approved(t);
  const draft = draftFor(f.build);
  const unit = f.build.units[1]!;
  draft.lessons[0]!.references.pop();
  draft.leftOut.push({ reason: "Repeats the introduction.", unit: unit.id });
  draft.lessons[0]!.title = { origin: "source", text: "The source title" };
  draft.lessons[0]!.goodPerformance = {
    sentence: 1,
    text: "Explain the mechanism clearly.",
  };
  f.build.approvedPlan!.level.milestones[0]!.sentences.push({
    references: [],
    text: "Explain decisions clearly.",
  });
  const writer = faux([call("finish_chapter", draft)]);
  f.build.models.chapters.priceAvailable = false;
  f.build.estimate = estimateCost(f.build, f.build.plan!);
  f.build.stopText = renderStop(f.build).replace(/^Answer: $/gmu, "Answer: ok");
  await writeFile(
    join(f.root, "courses", f.build.course, "stop.md"),
    f.build.stopText
  );
  await buildChapter({
    ...f,
    chapter: 1,
    chapters: () => Promise.resolve(writer.runtime),
    checker: () => Promise.resolve(faux([verdict()]).runtime),
  });
  const saved = await readJson(
    join(f.root, "courses", f.build.course, "chapters/1.json"),
    ChapterSchema
  );
  const callRecord = f.build.calls.find((c) => c.run === saved.run)!;
  callRecord.usage.input = 12_345;
  const page = renderChapter(saved, f.build);
  for (const id of [unit.id, unit.source, "core"]) {
    assert.ok(!page.includes(id), id);
  }
  for (const text of [
    "from the source",
    "the builder's own",
    "Explain decisions clearly.",
    "README.md — lines 1–2",
    "Build or do:",
    "Measure or observe:",
    "Shows:",
    "Where it comes from:",
    "Repeats the introduction.",
    f.build.calls
      .reduce((sum, c) => sum + c.usage.input, 0)
      .toLocaleString("en-US"),
    "partial total",
    "no list price; billed through your Claude Code plan",
  ]) {
    assert.ok(page.includes(text), text);
  }
  assert.equal(callRecord.listPrice, null);
  assert.match(page, /Shows: 1\n/u);
  assert.ok(!page.includes("(the builder's own)"));
  assert.ok(!page.includes("revision tries"));
  assert.match(page, /Check: accepted\./u);
  assert.match(
    page,
    /The source states no learning outcomes; all outcomes are the builder's wording/u
  );
});

test("CLI models are accepted as unpriced without fabricating rates, estimate is explicitly partial and checker stays priced", async (t) => {
  const f = await fixture(t);
  const settings = new ModelSettings(
    join(f.directory, "models.json"),
    new CredentialFileStore(join(f.directory, "credentials.json"))
  );
  const selected = await courseModels(
    { ...DEFAULT_MODELS, chapters: "claude-code/opus:high" },
    settings
  );
  assert.equal(selected.models.chapters.priceAvailable, false);
  f.build.models = selected.models;
  f.build.plan = planFor(f.build);
  f.build.estimate = estimateCost(f.build, f.build.plan);
  const cost = stopSections(f.build).find((s) => s.id === "cost")!.body;
  assert.match(cost, /partial total; leaves out rows with no list price/u);
  assert.match(cost, /no list price; billed through your Claude Code plan/u);
  await assert.rejects(
    courseModels(
      {
        ...DEFAULT_MODELS,
        chapters: "openai/gpt-6.1-sol:high",
        checker: "claude-code/opus:high",
      },
      settings
    ),
    /checker requires a catalogue-priced model/u
  );
});
