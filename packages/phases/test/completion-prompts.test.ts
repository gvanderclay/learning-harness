import assert from "node:assert/strict";
import { test } from "node:test";
import {
  loadSourceGroundedProbePrompt,
  loadTeacherPrompt,
  probeDoneSchema,
  probeDoneTool,
} from "../src/index.ts";

test("evidence tool describes the partial exception and reports malformed completion with its own schema", async () => {
  const tool = probeDoneTool(() => {
    throw new Error("Malformed authoring must not read state");
  }, true);
  assert.ok(tool.description.includes("learner-approved partial"));
  const result = await tool.execute("bad", {
    assessment: {
      forLearner: "- Start here.",
      strands: [{ assessment: "Measured", strand: "Reasoning" }],
    },
    completion: { version: 2 },
  });
  assert.equal(result.isError, true);
  const diagnostic = result.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
  for (const field of [
    "/completion/version",
    "briefId",
    "targetRevision",
    "kind",
    "strands",
    "omittedCriteria",
  ]) {
    assert.ok(diagnostic.includes(field), field);
  }
});
const directory = new URL("../prompts/", import.meta.url).pathname;
test("completion guidance and additive authoring are creation-policy scoped, historical composition stays available", async () => {
  const old = await loadSourceGroundedProbePrompt(directory);
  const current = await loadSourceGroundedProbePrompt(directory, true);
  assert.ok(!old.includes("# Concluding with saved answer evidence"));
  for (const rule of [
    "# Concluding with saved answer evidence",
    "There is no minimum question count",
    "N-correct exemption",
    "omit `partialChoice`",
    "A newer pending card blocks finishing",
    "Assessment wording may change without another card",
    "no carry-forward",
    "same turn",
  ]) {
    assert.ok(current.includes(rule), rule);
  }
  assert.equal(
    Object.hasOwn(probeDoneSchema().properties, "completion"),
    false
  );
  assert.equal(
    Object.hasOwn(probeDoneSchema(true).properties, "completion"),
    true
  );
});
test("only partial teachers receive the conservative unmeasured-prerequisite instruction", async () => {
  const old = await loadTeacherPrompt(directory);
  const partial = await loadTeacherPrompt(directory, true);
  assert.ok(!old.includes("# Plan from the saved assessment limits"));
  for (const rule of [
    "upper boundary is unknown, not mastered",
    "no demonstrated prerequisite",
    "Omitted criteria were not assessed",
    "superseded briefs",
    "Never prune an unmeasured unit as already held",
  ]) {
    assert.ok(partial.includes(rule), rule);
  }
});
