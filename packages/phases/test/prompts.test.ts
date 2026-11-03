import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compose, loadProbePrompt } from "../src/index.ts";

const directory = fileURLToPath(new URL("../prompts/", import.meta.url));

test("probe composition matches LearnHarness's own composeInstructions byte for byte", async () => {
  const expected = await readFile(
    new URL("fixtures/learnharness-prober.txt", import.meta.url)
  );
  assert.deepEqual(Buffer.from(await loadProbePrompt(directory)), expected);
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
