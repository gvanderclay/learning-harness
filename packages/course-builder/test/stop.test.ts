import assert from "node:assert/strict";
import { test } from "node:test";
import { estimateCost } from "../src/cost.ts";
import { renderStop } from "../src/stop.ts";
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
  assert.ok(
    text.indexOf("Estimated later-stage total:") <
      text.indexOf("Chapter writing:")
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
