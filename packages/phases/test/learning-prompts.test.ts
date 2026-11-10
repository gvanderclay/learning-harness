import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Type } from "typebox";
import { loadLearningProbePrompt, probeTurn } from "../src/index.ts";

const pasteExcerpt = /add the folder in the app's Settings or paste/u;
const assessmentOnly = /without planning or teaching/u;
const selectedLabInstructions = /check lab fit|selected lab's/u;
const readGrounding =
  /## Grounding — his material, not his description of it\n\nIf he references a local file, the `read` tool can inspect it directly; PDFs go through the `pdf` tool \(cited brief\)\.$/u;
const unarmedJobs = /`research`/u;
const noLab = /No lab is selected/u;
const noCapabilities =
  /no execution, standalone image, web or research tools, and no cross-session knowledge-graph tools/u;
const directory = join(import.meta.dirname, "../prompts");

test("goal prober copies pinned upstream goal/strand reasoning and keeps the base and six shared fragments verbatim", async () => {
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
  // The base and the six shared fragments, as composed upstream (prompts.test.ts pins the hash).
  const upstream = (
    await readFile(
      new URL("fixtures/learnharness-prober.txt", import.meta.url),
      "utf8"
    )
  ).split("\n\n---\n\n");
  assert.equal(learning.length, 9);
  for (const index of [0, 2, 3, 4, 5, 6, 8]) {
    assert.equal(
      learning[index],
      upstream[index],
      `unchanged fragment ${index}`
    );
  }
  const [, doctrine] = learning;
  assert.ok(doctrine);
  // Goal/strand reasoning stays verbatim; assessment-format.test.ts checks the sole conclusion
  // addition. Grounding keeps upstream's `read` line and drops unarmed pdf/research clauses.
  const beforeConclusion = (text: string) =>
    text.slice(0, text.indexOf("## 5."));
  assert.equal(beforeConclusion(doctrine), beforeConclusion(source.trim()));
  assert.doesNotMatch(doctrine, assessmentOnly);
  assert.match(doctrine, readGrounding);
  assert.doesNotMatch(doctrine, unarmedJobs);
  assert.doesNotMatch(doctrine, selectedLabInstructions);
  assert.match(learning[7] ?? "", noLab);
  assert.match(learning[7] ?? "", noCapabilities);
  assert.match(learning[7] ?? "", pasteExcerpt);
  const fileTool = (name: string) => ({
    description: name,
    execute: () => Promise.reject(new Error("not run")),
    label: name,
    name,
    parameters: Type.Object({}),
  });
  for (const mechanics of ["choice", "recall"] as const) {
    const gate = () => ({
      conclusion: null,
      pendingQuestions: 0,
      source: { assistantId: "a", ordinal: 0 },
    });
    const prompt = learning.join("\n\n---\n\n");
    const quizzing = mechanics === "choice" ? "probe" : "recall";
    assert.deepEqual(
      probeTurn(prompt, mechanics, gate).tools.map((tool) => tool.name),
      [quizzing, "ask_user_question", "probe_done"]
    );
    // Upstream createProberTools order: quizzing, ask, learner files, then probe_done.
    assert.deepEqual(
      probeTurn(
        prompt,
        mechanics,
        gate,
        ["read", "ls", "find", "grep"].map(fileTool)
      ).tools.map((tool) => tool.name),
      [
        quizzing,
        "ask_user_question",
        "read",
        "ls",
        "find",
        "grep",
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
