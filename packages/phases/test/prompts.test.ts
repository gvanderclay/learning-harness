import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  compose,
  loadLearningProbePrompt,
  loadTeacherPrompt,
} from "../src/index.ts";

const directory = fileURLToPath(new URL("../prompts/", import.meta.url));
const unexpectedShared = /Unexpected shared/u;

test("upstream provenance is untouched; the shared appendix holds only the six copied fragments", async () => {
  const original = await readFile(
    new URL("fixtures/learnharness-prober.txt", import.meta.url)
  );
  assert.equal(
    createHash("sha256").update(original).digest("hex"),
    "978f21a5223716cdcb603e19b7d716b722b8f959c907dcb1260ce48ad527ec42"
  );
  const upstream = original.toString("utf8").split("\n\n---\n\n");
  assert.equal(upstream.length, 9);
  const shared = (await readdir(join(directory, "shared"))).toSorted();
  assert.deepEqual(shared, [
    "10-voice.md",
    "15-accuracy.md",
    "16-mental-model.md",
    "20-question-tools.md",
    "25-confidence.md",
    "40-formatting.md",
  ]);
  // Upstream fragments 2–6 and 8 are the shared appendix around its learner-files fragment (7).
  const copied = await Promise.all(
    shared.map((name) => readFile(join(directory, "shared", name), "utf8"))
  );
  assert.deepEqual(
    copied.map((text) => text.trim()),
    [2, 3, 4, 5, 6, 8].map((index) => upstream[index])
  );
});

test("each learner-files variant composes in the shared learner-files position", async () => {
  const variant = (name: string) =>
    readFile(join(directory, name, "30-learner-files.md"), "utf8");
  const [prober, teacher, proberFiles, teacherFiles] = await Promise.all([
    loadLearningProbePrompt(directory),
    loadTeacherPrompt(directory),
    variant("learning-shared"),
    variant("teacher-shared"),
  ]);
  const probeParts = prober.split("\n\n---\n\n");
  const teacherParts = teacher.split("\n\n---\n\n");
  assert.equal(probeParts.at(-2), proberFiles.trim());
  assert.equal(teacherParts.at(-2), teacherFiles.trim());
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
  const shared = [
    "system-prompt.md",
    "shared/10-voice.md",
    "shared/15-accuracy.md",
    "shared/16-mental-model.md",
    "shared/20-question-tools.md",
    "shared/25-confidence.md",
    "shared/40-formatting.md",
  ];
  const loaders = [
    {
      load: loadLearningProbePrompt,
      required: [
        ...shared,
        "learning-prober/10-probe-doctrine.md",
        "learning-shared/30-learner-files.md",
      ],
    },
    {
      load: loadTeacherPrompt,
      required: [
        ...shared,
        "teacher/05-method.md",
        "teacher/40-jobs.md",
        "teacher-shared/30-learner-files.md",
      ],
    },
  ];
  await Promise.all(
    loaders.flatMap(({ load, required }, loader) =>
      required.map(async (missing, index) => {
        const copy = join(root, `${loader}-${index}`);
        await cp(directory, copy, { recursive: true });
        await rm(join(copy, missing));
        await assert.rejects(
          load(copy),
          (error: unknown) =>
            error instanceof Error &&
            (error.message.includes(missing) ||
              ("code" in error && error.code === "ENOENT"))
        );
      })
    )
  );
});

test("a stray shared learner-files fragment is refused, not silently replaced", async (t) => {
  const scratch = join(import.meta.dirname, "../../../.scratch/tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "phase-prompts-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  await cp(directory, root, { recursive: true });
  await cp(
    join(root, "learning-shared", "30-learner-files.md"),
    join(root, "shared", "30-learner-files.md")
  );
  await assert.rejects(loadLearningProbePrompt(root), unexpectedShared);
});
