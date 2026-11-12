import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { loadPracticePrompt } from "../src/index.ts";

const directory = join(import.meta.dirname, "../prompts");
const forbidden = /# The plan|## Confidence|## Question tools/u;
// Source hashes measured from LearnHarness a636647, not generated from the local copies.
const copies = [
  [
    "00-base.md",
    "e6f0bbbd51499b29813204a565abcb50f3790c0574866113dc907fb92eb4fc50",
  ],
  [
    "10-doctrine.md",
    "0dca0dbbed31465c1801210c2e89d38a2fc3851fa84d2cb5ff122fa6dd049d98",
  ],
] as const;
test("practice composes the exact upstream base/doctrine, local material adaptation and curated shared appendix, without teaching mechanics", async () => {
  const prompt = await loadPracticePrompt(directory);
  const sources = await Promise.all(
    copies.map(async ([file, hash]) => ({
      hash,
      source: await readFile(join(directory, "practice", file), "utf8"),
    }))
  );
  for (const { source, hash } of sources) {
    assert.equal(createHash("sha256").update(source).digest("hex"), hash);
    assert.ok(prompt.includes(source.trim()));
  }
  assert.equal(prompt.split("\n\n---\n\n").length, 7);
  assert.ok(prompt.includes("practice_material"));
  assert.ok(prompt.includes("Before the session ends, retest every miss"));
  assert.ok(prompt.includes("one rung per request"));
  assert.ok(
    prompt.includes("the pause is where this session's teaching lives")
  );
  assert.doesNotMatch(prompt, forbidden);
});
