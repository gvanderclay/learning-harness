import assert from "node:assert/strict";
import { test } from "node:test";
import { AssessmentSchema } from "@learning-harness/contract";
import { Value } from "typebox/value";
import { assessmentWire } from "../src/history.ts";

test("assessment wire keeps the learner list and tutor notes without synthesizing old content", () => {
  const notes = {
    strands: [{ assessment: "Floor: s. Ceiling: t (70%).", strand: "s" }],
    summary: "Start from s.",
  };
  const assessment = {
    ...notes,
    forLearner: "- You know s.\n- We'll start with t.",
  };
  assert.deepEqual(assessmentWire(assessment), assessment);
  assert.deepEqual(assessmentWire(notes), notes);
  assert.equal(
    Value.Check(AssessmentSchema, { ...notes, forLearner: 42 }),
    false
  );
});
