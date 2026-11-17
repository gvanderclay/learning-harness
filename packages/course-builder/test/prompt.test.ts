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

test("chapter milestone assignment includes prerequisites of both the lesson and its lab", async () => {
  const prompt = await readFile(
    new URL("../prompts/chapter.md", import.meta.url),
    "utf8"
  );
  assert.match(
    prompt,
    /A lesson, including\s+its lab, must be at the same or a later milestone than every lesson in this\s+chapter it depends on/u
  );
  assert.ok(prompt.includes("because the course visits milestones in order"));
});

// The builder serves any subject (map.md, Domain). Examples drawn from the
// owner's first course crept into two prompts; this catches the same words.
test("no builder prompt names the subject of the owner's first course", async () => {
  for (const name of ["outline.md", "chapter.md", "checker.md"]) {
    const prompt = (
      await readFile(new URL(`../prompts/${name}`, import.meta.url), "utf8")
    ).toLowerCase();
    for (const word of ["interview", "system design", "throughput"]) {
      assert.ok(!prompt.includes(word), `${name}: ${word}`);
    }
  }
});
