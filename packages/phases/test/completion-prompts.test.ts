import assert from "node:assert/strict";
import { test } from "node:test";
import {
  loadSourceGroundedProbePrompt,
  loadTeacherPrompt,
  probeDoneSchema,
} from "../src/index.ts";

const directory = new URL("../prompts/", import.meta.url).pathname;
test("completion guidance and additive authoring are creation-policy scoped, historical composition stays available", async () => {
  const old = await loadSourceGroundedProbePrompt(directory);
  const current = await loadSourceGroundedProbePrompt(directory, true);
  assert.ok(!old.includes("# Concluding with saved answer evidence"));
  for (const rule of [
    "# Concluding with saved answer evidence",
    "There is no minimum question count",
    "N-correct exemption",
    'partialChoice: "fN"',
    "a newer choice",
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
