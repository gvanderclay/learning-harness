import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// This checks the owner-rule wiring, not live compliance or the truth of a model's claims.
test("outline prompt carries the published-material, milestones and backbone decisions without owner-source examples", async () => {
  const prompt = await readFile(
    new URL("../prompts/outline.md", import.meta.url),
    "utf8"
  );
  for (const rule of [
    "Every course has named milestones",
    "same published material's own",
    "source curriculum's own stages",
    "Search the web even when local sources were supplied",
    "Bodies that set or assess",
    "Established books and courses by named authors",
    "Anonymous posts and forums are never",
    "Use one published description",
    "take the level and milestone sentences only from that description",
    "Do not blend descriptions",
    "list what you searched and what is",
    "builder's own judgement",
    "one backbone source",
    "Scope by top-level parts",
    "learner's other archived sources",
    "which named milestone",
  ]) {
    assert.ok(prompt.includes(rule), rule);
  }
  assert.ok(!prompt.includes("senior system design"));
  assert.ok(!prompt.includes("SDE-Interview"));
});
