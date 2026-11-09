import assert from "node:assert/strict";
import { test } from "node:test";
import { HANDOFF_TEXT } from "../src/texts.ts";

// LearnHarness src/core/contracts/chat.ts:187–192 at dc4c398, unchanged at 713377f.
const upstreamHandoff =
  "Next: plan the full teaching arc from my current understanding to the goal understanding. " +
  "Apply the teaching methodology in your system prompt, and find the optimal way to teach me this. " +
  "Find the unconditional truths, plan the motivated derivations/discoveries, so every reasoning step has to land as obviously true. " +
  "Take your time here and really think this through. " +
  "When it's genuinely reasoned out, call plan_init and present the plan; I'll accept it or ask for changes.";

test("handoff copies upstream plus exactly the course-overview instruction", () => {
  const instruction =
    " as a short high-level overview of my course (a few sentences or a short list, not an essay), without restating what the map shows";
  assert.equal(
    HANDOFF_TEXT,
    upstreamHandoff.replace(
      "present the plan;",
      `present the plan${instruction};`
    )
  );
});
