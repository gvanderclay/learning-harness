import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { loadPracticePrompt } from "../src/index.ts";

const directory = join(import.meta.dirname, "../prompts");
const forbidden = /# The plan|## Confidence|## Question tools/u;
// Upstream a636647 source hashes, not generated from the local copies.
const baseHash =
  "e6f0bbbd51499b29813204a565abcb50f3790c0574866113dc907fb92eb4fc50";
const doctrineHash =
  "0dca0dbbed31465c1801210c2e89d38a2fc3851fa84d2cb5ff122fa6dd049d98";

// Owner-approved corrections to the copied base (spec §11): practice starts from the saved plan
// snapshot and has no graph reader, background research job or dismissal synthesis. Reversing
// each edit must reproduce the pinned upstream bytes.
const upstreamOpening = `Material arrives two ways, and both are first-class starts:

- **Picked propositions** — the session context carries them at the top of the transcript (ids ready for the \`problem\` tool's target field). This is the primary path: the first reply poses from them directly.
- **Free-form** — a topic in the learner's own words, course material, files or PDFs they reference. Read what they point at (the side tools below); a topic description is already material enough to pose against. Never balk at a free-form start — never refuse it, never ask the learner to restate it in some other form, never treat picked propositions as the only legitimate entry.

Either way, the law is the same: **as soon as the material for a problem exists, the reply poses.** At most one short line of orientation before the \`problem\` call — never a warm-up exchange, never clarifying questions when the material already bounds the demand. Calibration comes from the opening demands themselves (the doctrine's open-warm arc), not from an interview.`;
const appOpening = `Material arrives one way: the session context carries the saved plan's nodes and dependencies at the top of the transcript (ids ready for the \`problem\` tool's target field), and \`practice_material\` reads the saved assessment and taught text. The first reply poses from that material directly.

The law is the same: **as soon as the material for a problem exists, the reply poses.** At most one short line of orientation before the \`problem\` call — never a warm-up exchange, never clarifying questions when the material already bounds the demand. Calibration comes from the opening demands themselves (the doctrine's open-warm arc), not from an interview.`;
const upstreamTarget =
  "When the session's material lives in the map, target takes the proposition ids from the session context — ids are how every problem is traced to the propositions it exercises. When it does not (a topic with nothing in the map), omit target entirely: problems stand on their own, untagged.";
const appTarget =
  "`target` takes plan node ids from the session material — ids are how a problem is traced to the nodes it exercises. Omit it when a demand cannot honestly be tagged: problems stand on their own, untagged.";
const upstreamTail = `**Dismissals.** The learner may discard a problem without concluding it. You will see the synthesis arrive as a conclude call with outcome "dismissed" — treat it as full surrender of that problem (the reveal was declined; mark it for a fresh-surface retest if it mattered). The dismissal concludes the problem like any other: the pause law applies — no new problem until the learner's explicit go-ahead. Do not comment on the dismissal beyond what the stream needs.

**Fact checks.** If a fact you're about to put into a problem, model solution, verdict, or hint feels even slightly unsure, research it before posing. The check runs in the background and arrives as a message — pose the problem once it lands. A wrong model solution grades the learner against a lie.

**The side tools.** The learner's files (read, ls, find, grep — PDFs through a pdf job) and the map readers (list_sessions, list_propositions) cover the occasional need: no picked propositions — look at the map; he references a file — read it.`;
const appTail =
  "**The side tools.** The learner's files (read, ls, find, grep — PDFs through the `pdf` tool) cover the occasional need when he references a file; the saved plan and `practice_material` are the material otherwise.";
const capabilityEdits = [
  [appOpening, upstreamOpening],
  [appTarget, upstreamTarget],
  [appTail, upstreamTail],
] as const;

function restoredBase(base: string): string {
  return capabilityEdits.reduce(
    (text, [ours, upstream]) => text.replace(ours, upstream),
    base
  );
}

test("practice composes the exact upstream base/doctrine, local material adaptation and curated shared appendix, without teaching mechanics", async () => {
  const prompt = await loadPracticePrompt(directory);
  const [base, doctrine] = await Promise.all(
    ["00-base.md", "10-doctrine.md"].map((file) =>
      readFile(join(directory, "practice", file), "utf8")
    )
  );
  assert.ok(base && doctrine);
  // The doctrine is copied unchanged; the base differs only in the documented capability edits.
  assert.equal(
    createHash("sha256").update(doctrine).digest("hex"),
    doctrineHash
  );
  assert.equal(
    createHash("sha256").update(restoredBase(base)).digest("hex"),
    baseHash
  );
  assert.ok(prompt.includes(base.trim()));
  assert.ok(prompt.includes(doctrine.trim()));
  assert.equal(prompt.split("\n\n---\n\n").length, 7);
  assert.ok(prompt.includes("practice_material"));
  assert.ok(prompt.includes("Before the session ends, retest every miss"));
  assert.ok(prompt.includes("one rung per request"));
  assert.ok(
    prompt.includes("the pause is where this session's teaching lives")
  );
  assert.doesNotMatch(prompt, forbidden);
});

test("practice base promises only the saved-plan material and side tools this app has", async () => {
  const prompt = await loadPracticePrompt(directory);
  for (const stale of [
    "both are first-class starts",
    "**Free-form**",
    "synthesis arrive as a conclude call",
    "**Fact checks.**",
    "map readers",
    "pdf job",
    "a topic with nothing in the map",
  ]) {
    assert.ok(!prompt.includes(stale), `stale capability: ${stale}`);
  }
  for (const corrected of [
    "the session context carries the saved plan's nodes and dependencies",
    "`practice_material` reads the saved assessment and taught text",
    "`target` takes plan node ids from the session material",
    "PDFs through the `pdf` tool",
  ]) {
    assert.ok(
      prompt.includes(corrected),
      `missing corrected text: ${corrected}`
    );
  }
});
