import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateCost } from "../src/cost.ts";
import { renderStop, stopSections } from "../src/stop.ts";
import { fixture, planFor } from "./support.ts";

test("stop renders names, structured references, grouped omissions, sizes, readable costs and information outside answers", async (t) => {
  const f = await fixture(t);
  const { build } = f;
  const source = build.sources[0]!;
  const plan = planFor(build);
  const pdf = structuredClone(build.units[0]!);
  pdf.path = "book.pdf";
  pdf.kind = "pdf";
  pdf.id = "pdf1";
  pdf.start = 1;
  pdf.end = 5;
  pdf.title = "Opening";
  const second = {
    ...pdf,
    end: 10,
    id: "pdf2",
    start: 6,
    title: "Another chapter",
  };
  build.units.push(pdf, second);
  build.units[0]!.size.tokens = 12_345;
  const folder = structuredClone(build.units[1]!);
  folder.id = "left1";
  folder.path = "Unused/a.md";
  const folder2 = { ...folder, id: "left2", path: "Unused/b.md" };
  build.units.push(folder, folder2);
  plan.scope[0]!.units.push(pdf.id, second.id);
  plan.scope.push({
    inScope: false,
    part: "Unused part",
    reason: "Not needed.",
    source: source.id,
    units: [folder.id, folder2.id],
  });
  plan.leftOut = [{ reason: "Duplicate introduction.", unit: second.id }];
  plan.chapters.push({ title: "Book work", units: [pdf.id] });
  plan.level.sentences.push({
    references: [
      {
        kind: "named-book-or-course",
        pages: { end: 5, start: 1 },
        path: "book.pdf",
        source: source.id,
      },
    ],
    text: "A local claim.",
  });
  build.plan = plan;
  build.estimate = estimateCost(build, plan);
  source.skipped = [
    { path: ".npmrc", reason: "hidden file or folder" },
    { path: ".envrc", reason: "hidden file or folder" },
  ];
  build.searches = ["a query", "a query"];
  build.opened = ["https://example.org/stages"];
  const text = renderStop(build);
  assert.match(text, /Milestone 1: Core/u);
  assert.ok(!text.includes("Milestone core"));
  assert.ok(!text.includes(source.id));
  assert.match(
    text,
    /book\.pdf\n {2}Pages 1–5\n {2}book or course by a named author/u
  );
  assert.match(text, /Unused\/ — 2 files/u);
  assert.ok(!text.includes("Unused/a.md"));
  assert.ok(
    text.indexOf("Left out: Duplicate introduction.") <
      text.indexOf("<!-- answer:scope -->")
  );
  assert.ok(text.includes(build.estimate.tokens.toLocaleString("en-US")));
  assert.ok(build.estimate.tokens.toLocaleString("en-US").includes(","));
  assert.match(text, /limit 100,000 estimated tokens/u);
  assert.match(text, /Estimated chapter calls, including checks and repairs:/u);
  assert.match(text, /Estimated chapter time:/u);
  assert.match(text, /Joining time is not measured or included/u);
  assert.ok(
    text.indexOf("Estimated later-stage total:") <
      text.indexOf("Chapter writing, including batched repairs:")
  );
  assert.ok(text.indexOf("Files not copied") > text.lastIndexOf("Answer:"));
  assert.ok(
    text.indexOf("Search and reading record") > text.lastIndexOf("Answer:")
  );
  assert.equal(text.split("a query").length, 2);
  assert.equal(text.split("hidden file or folder").length, 2);
  const scope = text
    .split("## In and left out")[1]!
    .split("<!-- answer:scope -->")[0]!;
  assert.equal(scope.split("book.pdf").length, 2);
  assert.match(text, /A chapter is a piece of work/u);
});

test("stop shows whole text folders as counts where material is taught, keeps reasons visible, and names a single page", async (t) => {
  const { build } = await fixture(t);
  const source = build.sources[0]!;
  const plan = planFor(build);
  const note = structuredClone(build.units[1]!);
  note.kind = "text";
  note.id = "note1";
  note.path = "Notes/a.md";
  const note2 = { ...note, id: "note2", path: "Notes/b.md" };
  const kept = { ...note, id: "kept1", path: "Mixed/a.md" };
  const dropped = { ...note, id: "dropped1", path: "Mixed/b.md" };
  build.units.push(note, note2, kept, dropped);
  plan.scope[0]!.units.push(note.id, note2.id, kept.id, dropped.id);
  plan.leftOut = [{ reason: "Repeats the first file.", unit: dropped.id }];
  plan.chapters.push({ title: "Notes work", units: [note.id, note2.id] });
  plan.level.sentences.push({
    references: [
      {
        kind: "named-book-or-course",
        lines: { end: 7, start: 7 },
        path: note.path,
        source: source.id,
      },
    ],
    text: "A one-line claim.",
  });
  build.plan = plan;
  build.estimate = estimateCost(build, plan);
  const text = renderStop(build);
  const scope = text
    .split("## In and left out")[1]!
    .split("<!-- answer:scope -->")[0]!;
  assert.match(scope, /Notes\/ — 2 files/u);
  assert.ok(!scope.includes("Notes/a.md"));
  // A folder holding a file with its own left-out reason is listed file by file.
  assert.match(
    scope,
    /Mixed\/a\.md\nMixed\/b\.md\n {4}Left out: Repeats the first file\./u
  );
  assert.ok(!scope.includes("Lines 1"));
  const chapters = text.split("## Chapters (information only)")[1]!;
  assert.match(chapters, /Notes work[^\n]*\nNotes\/ — 2 files/u);
  assert.match(text, /Notes\/a\.md\n {2}Line 7\n/u);
});

test("stop text wraps at spaces without breaking a web address and lists what was looked for", async (t) => {
  const { build } = await fixture(t);
  const plan = planFor(build);
  const address = `https://example.org/${"a".repeat(100)}`;
  plan.gaps = [
    {
      found: `${"word ".repeat(20)}${address} and more.`,
      searched: ["The first place.", "The second place."],
      topic: "A topic",
    },
  ];
  build.plan = plan;
  build.estimate = estimateCost(build, plan);
  const gaps = stopSections(build).find((s) => s.id === "gaps")?.body ?? "";
  assert.match(
    gaps,
    /Looked for:\n {2}- The first place\.\n {2}- The second place\.\nFound:\n {2}word/u
  );
  // The address is longer than a line, so it stands alone, unbroken.
  assert.ok(gaps.split("\n").includes(`  ${address}`));
  assert.ok(
    gaps.split("\n").every((l) => l.length <= 86 || l.includes(address))
  );
});

test("a part called in scope whose every unit is left out is labelled left out, with its reasons", async (t) => {
  const { build } = await fixture(t);
  const source = build.sources[0]!;
  const plan = planFor(build);
  const extra = {
    ...structuredClone(build.units[1]!),
    id: "extra1",
    path: "Extra/a.md",
  };
  build.units.push(extra);
  plan.scope.push({
    inScope: true,
    part: "Reference matter",
    reason: "Accounted for, not taught.",
    source: source.id,
    units: [extra.id],
  });
  plan.leftOut = [{ reason: "Lookup only.", unit: extra.id }];
  build.plan = plan;
  build.estimate = estimateCost(build, plan);
  const scope = stopSections(build).find((s) => s.id === "scope")?.body ?? "";
  assert.match(scope, /LEFT OUT: Reference matter/u);
  assert.ok(!scope.includes("IN: Reference matter"));
  assert.match(scope, /Extra\/a\.md\n {4}Left out: Lookup only\./u);
  build.searches = [`${"long query ".repeat(12)}end`];
  const record = renderStop(build).split("Search queries:\n")[1] ?? "";
  assert.match(record, /^long query[^\n]*\n {4}\S/u);
});

test("planning usage sits outside the answered cost section, so a revision does not clear its approval", async (t) => {
  const { build } = await fixture(t);
  const plan = planFor(build);
  build.plan = plan;
  build.estimate = estimateCost(build, plan);
  const cost = () => stopSections(build).find((s) => s.id === "cost")?.body;
  const before = cost();
  build.calls.push({
    at: new Date(0).toISOString(),
    model: build.models.planning.selection,
    run: "revision",
    usage: {
      cacheRead: 0,
      cacheWrite: 0,
      cost: { cacheRead: 0, cacheWrite: 0, input: 1, output: 0.5, total: 1.5 },
      input: 10,
      output: 5,
      totalTokens: 15,
    },
  });
  assert.equal(cost(), before);
  const text = renderStop(build);
  assert.ok(
    text.indexOf("Planning calls so far:") > text.lastIndexOf("Answer:")
  );
  assert.match(text, /Planning calls so far: [0-9,]+, \$[0-9]+\.[0-9]{4}/u);
});
