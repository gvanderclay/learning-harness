import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  loadLearningProbePrompt,
  loadProbePrompt,
  probeTurn,
} from "../src/index.ts";

const pasteExcerpt = /ask him to paste/u;
const assessmentOnly = /without planning or teaching/u;
const selectedLabInstructions =
  /check lab fit|selected lab's|read.*inspect it directly/u;
const noLab = /No lab is selected/u;
const noCapabilities =
  /no filesystem, search, execution, PDF or research tools, and no cross-session knowledge-graph tools/u;
const directory = join(import.meta.dirname, "../prompts");

test("goal prober copies pinned upstream goal/strand reasoning and preserves all seven unchanged legacy fragments", async () => {
  const source = await readFile(
    new URL("fixtures/learnharness-goal-prober.txt", import.meta.url),
    "utf8"
  );
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    "b6d12a8699e42abc85b89f76410a7d9f74d5b15ddfa4392dfaff9ff7191fdcfc"
  );
  const learning = (await loadLearningProbePrompt(directory)).split(
    "\n\n---\n\n"
  );
  const legacy = (await loadProbePrompt(directory)).split("\n\n---\n\n");
  assert.equal(learning.length, 9);
  for (const index of [0, 2, 3, 4, 5, 6, 8]) {
    assert.equal(learning[index], legacy[index], `unchanged fragment ${index}`);
  }
  const [, doctrine] = learning;
  assert.ok(doctrine);
  // Increment 2 restores upstream's whole doctrine, conclusion included; only the grounding
  // section (absent read/pdf/research tools) stays adapted.
  const beforeGrounding = (text: string) =>
    text.slice(0, text.indexOf("## Grounding"));
  assert.equal(beforeGrounding(doctrine), beforeGrounding(source.trim()));
  assert.doesNotMatch(doctrine, assessmentOnly);
  assert.match(doctrine, pasteExcerpt);
  assert.doesNotMatch(doctrine, selectedLabInstructions);
  assert.match(learning[7] ?? "", noLab);
  assert.match(learning[7] ?? "", noCapabilities);
  for (const mechanics of ["choice", "recall"] as const) {
    const plan = probeTurn(
      learning.join("\n\n---\n\n"),
      mechanics,
      () => ({
        conclusion: null,
        pendingQuestions: 0,
        source: { assistantId: "a", ordinal: 0 },
      }),
      "teacher"
    );
    assert.deepEqual(
      plan.tools.map((tool) => tool.name),
      [
        mechanics === "choice" ? "probe" : "recall",
        "ask_user_question",
        "probe_done",
      ]
    );
  }
});

test("learning prompt startup refuses either missing adapted fragment", async (t) => {
  const scratch = join(import.meta.dirname, "../../../.scratch/tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "learning-prompts-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  await Promise.all(
    [
      "learning-prober/10-probe-doctrine.md",
      "learning-shared/30-learner-files.md",
    ].map(async (missing) => {
      const copy = join(root, missing.split("/")[0] ?? "");
      await cp(directory, copy, { recursive: true });
      await rm(join(copy, missing));
      await assert.rejects(loadLearningProbePrompt(copy), Error);
    })
  );
});
