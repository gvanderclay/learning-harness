import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compose, loadProbePrompt, probeTurn } from "../src/index.ts";
import { doneInput } from "./support.ts";

const directory = fileURLToPath(new URL("../prompts/", import.meta.url));
const unsupportedTools =
  /`(?:read|find|ls|grep|pdf|research|list_sessions|list_propositions)`/u;
const unsupportedInstructions =
  /never ask him to paste|locating and reading them is your job|hand off to the teaching phase|teaching phase takes over|teacher plans from it|re-teach around it/u;
const readOnlyAssessment = /saved, read-only assessment/u;
const probeOnlyStop =
  /probe-only session stops here, without planning or teaching/u;

test("upstream provenance is untouched; only the three documented prompt fragments differ", async () => {
  const original = await readFile(
    new URL("fixtures/learnharness-prober.txt", import.meta.url)
  );
  assert.equal(
    createHash("sha256").update(original).digest("hex"),
    "978f21a5223716cdcb603e19b7d716b722b8f959c907dcb1260ce48ad527ec42"
  );
  const upstream = original.toString("utf8").split("\n\n---\n\n");
  const active = (await loadProbePrompt(directory)).split("\n\n---\n\n");
  assert.equal(active.length, 9);
  assert.equal(upstream.length, 9);
  // spec §11: doctrine, confidence repair wording, and material access only.
  for (const index of [0, 2, 3, 4, 5, 8]) {
    assert.equal(active[index], upstream[index], `unchanged fragment ${index}`);
  }
  for (const index of [1, 6, 7]) {
    assert.notEqual(
      active[index],
      upstream[index],
      `adapted fragment ${index}`
    );
  }
  assert.equal(
    active[6],
    upstream[6]
      ?.replace(
        "Name the crack, probe it gently, and re-teach around it.",
        "Name the crack and probe its extent; record it in the assessment rather than re-teaching it here."
      )
      .replace(
        "a shaky near-miss or an honest gap — a small correction usually suffices.",
        "a shaky near-miss or an honest gap — probe around it to locate the edge."
      )
  );
  const strands = (text: string) =>
    text.slice(text.indexOf("## 3."), text.indexOf("## 5."));
  assert.ok(active[1] && upstream[1]);
  assert.equal(
    strands(active[1]),
    strands(upstream[1]),
    "strand bracketing is unchanged"
  );
});

test("composed active instructions and armed tools describe only the probe's capabilities and stopping point", async () => {
  const prompt = await loadProbePrompt(directory);
  assert.ok(prompt.includes("two measurements"));
  assert.ok(prompt.includes("whole selected lab spec plus this conversation"));
  assert.ok(
    prompt.includes(
      "no filesystem, search, execution, PDF, research, or persistent-map tools"
    )
  );
  assert.ok(prompt.includes("ask him to paste the necessary excerpt"));
  assert.ok(prompt.includes("Before graded probing, find his current aim"));
  assert.ok(prompt.includes("selected lab's Goal and Crux fit it"));
  assert.ok(prompt.includes("do not ask him to repeat them"));
  assert.ok(prompt.includes("let him decide before probing that scope"));
  assert.ok(
    prompt.includes(
      "Other-lab suggestions, research, and course edits are deferred"
    )
  );
  assert.ok(prompt.includes("Questions, not teaching or orientation"));
  assert.ok(prompt.includes("assessment is saved and shown read-only"));
  assert.ok(prompt.includes("written from the evidence"));
  assert.ok(prompt.includes("one question at a time"));

  await Promise.all(
    (["choice", "recall"] as const).map(async (mechanics) => {
      const plan = probeTurn(prompt, mechanics, () => ({
        conclusion: null,
        pendingQuestions: 0,
        source: { assistantId: "a", ordinal: 0 },
      }));
      assert.deepEqual(
        plan.tools.map((tool) => tool.name),
        [
          mechanics === "choice" ? "probe" : "recall",
          "ask_user_question",
          "probe_done",
        ]
      );
      const done = plan.tools.at(-1);
      assert.ok(done);
      const result = await done.execute("d", doneInput);
      const activeText = [
        plan.systemPrompt,
        ...plan.tools.map((tool) => tool.description),
        JSON.stringify(done.parameters),
        ...result.content.flatMap((block) =>
          block.type === "text" ? [block.text] : []
        ),
      ].join("\n");
      assert.doesNotMatch(activeText, unsupportedTools);
      assert.doesNotMatch(activeText, unsupportedInstructions);
      assert.match(done.description, readOnlyAssessment);
      assert.match(JSON.stringify(result.content), probeOnlyStop);
    })
  );
});

test("composition trims, omits empty and nonnumbered fragments, and sorts each appendix independently", () => {
  const numberedPhase = [
    { name: "20-end.md", text: "  second\n" },
    { name: "README.md", text: "not model input" },
    { name: "10-start.md", text: "\nfirst  " },
    { name: "15-empty.md", text: " \n" },
  ];
  const before = structuredClone(numberedPhase);
  assert.equal(
    compose({
      base: "\nbase\n",
      numberedPhase,
      numberedShared: [
        { name: "05-shared.md", text: "\nshared\n" },
        { name: "01-not a fragment.md", text: "ignore" },
      ],
    }),
    "base\n\n---\n\nfirst\n\n---\n\nsecond\n\n---\n\nshared"
  );
  assert.deepEqual(numberedPhase, before);
});

test("loading refuses every missing required source file instead of composing a smaller prompt", async (t) => {
  const scratch = join(import.meta.dirname, "../../../.scratch/tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "phase-prompts-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const required = [
    "system-prompt.md",
    "prober/10-probe-doctrine.md",
    "shared/10-voice.md",
    "shared/15-accuracy.md",
    "shared/16-mental-model.md",
    "shared/20-question-tools.md",
    "shared/25-confidence.md",
    "shared/30-learner-files.md",
    "shared/40-formatting.md",
  ];
  await Promise.all(
    required.map(async (missing, index) => {
      const copy = join(root, String(index));
      await cp(directory, copy, { recursive: true });
      await rm(join(copy, missing));
      await assert.rejects(
        loadProbePrompt(copy),
        (error: unknown) =>
          error instanceof Error && error.message.includes(missing)
      );
    })
  );
});
