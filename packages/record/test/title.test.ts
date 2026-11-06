import assert from "node:assert/strict";
import { test } from "node:test";
import type { TranscriptEntry } from "../src/index.ts";
import { learningTitle } from "../src/title.ts";

function opening(
  content: string,
  origin: "learner" | "lab-material" | "resume" = "learner"
): TranscriptEntry {
  return {
    id: content,
    kind: "user",
    message: { content, role: "user", timestamp: 1 },
    origin,
  };
}

test("learning titles use only the first saved nonblank learner opening, bounded by Unicode code points", () => {
  assert.equal(learningTitle([]), "New learning");
  assert.equal(
    learningTitle([
      opening("not a goal", "resume"),
      opening("spec", "lab-material"),
      opening(" \n "),
      opening("  Learn\n caching  "),
      opening("later request"),
    ]),
    "Learn caching"
  );
  const emoji = "🦦";
  assert.equal(learningTitle([opening(emoji.repeat(200))]), emoji.repeat(120));
});
