import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  loadLearningProbePrompt,
  loadProberV2Prompt,
  loadSourceGroundedProbePrompt,
} from "../src/index.ts";

const directory = join(import.meta.dirname, "../prompts");
const names = [
  "00-common.md",
  "10-probing.md",
  "20-sources-and-brief.md",
  "30-question-check.md",
  "40-finishing.md",
];
const escalation =
  "After a correct answer on a strand whose ceiling is still unmeasured, make the next graded question a harder follow-up on that same criterion before sampling another criterion. Compare its required reasoning with the last correct question there: name privately the additional inference it tests; another clause of the expectation is not by itself an increase in difficulty. If the available support would force an equal or easier question, read further for that harder inference using the same criterion. Once the learner has answered two successively harder follow-ups on a strand correctly and confidently, and the hardest inference the goal needs there has been asked, leave that ceiling unmeasured, sample the next strand, and name the unmeasured limit when you propose a finish.";

test("stamped prober escalates on the same criterion with a bounded strong-learner path exactly once", async () => {
  const prompt = await loadProberV2Prompt(directory);
  assert.equal(prompt.split(escalation).length - 1, 1);
  assert.ok(
    prompt.includes(
      `${escalation}\n\nChoose that follow-up from the last answer:\n\n- Correct and confident: jump sharply above the last correct question.`
    )
  );
  assert.equal(prompt.length, 19_747);
  assert.equal(
    createHash("sha256").update(prompt).digest("hex"),
    "bd3b51cf96b3b0bba281530454349d68fd451f130b517a370ac4186b5db1005f"
  );
});

test("unstamped prober compositions stay byte-identical to main 08e9d24", async () => {
  // Hashes composed independently from git-show fragments at the pinned base.
  const variants = [
    [
      await loadLearningProbePrompt(directory),
      "8ebf473f3e22b011c08e51431b85a30cdbe744a1e86091847e444f0620e69931",
    ],
    [
      await loadSourceGroundedProbePrompt(directory),
      "5a3a9a605982156c6a3080ab3b7ace9a64ca57997084d5f8aedec814cfbc33e3",
    ],
    [
      await loadSourceGroundedProbePrompt(directory, true),
      "d80e969f4bbe2d119ec355ea3a199b0e8f323a2c9715f4aeae7d685b1098bab5",
    ],
  ] as const;
  for (const [prompt, hash] of variants) {
    assert.equal(createHash("sha256").update(prompt).digest("hex"), hash);
    assert.ok(!prompt.includes(escalation));
  }
});

test("v2 loader requires all five ordered fragments and stays under the prompt size guard", async (t) => {
  const load = loadProberV2Prompt;
  const expected = (
    await Promise.all(
      names.map((name) => readFile(join(directory, "prober-v2", name), "utf8"))
    )
  )
    .map((text) => text.trim())
    .join("\n\n---\n\n");
  assert.equal(await load(directory), expected);
  assert.ok(expected.length < 22_000, `prompt size ${expected.length}`);
  const root = await mkdtemp(
    join(import.meta.dirname, "../../../.scratch/tmp/v2-prompts-")
  );
  t.after(() => rm(root, { force: true, recursive: true }));
  await Promise.all(
    names.map(async (name) => {
      const copy = join(root, name);
      await cp(directory, copy, { recursive: true });
      await rm(join(copy, "prober-v2", name));
      await assert.rejects(
        load(copy),
        (error: unknown) =>
          error instanceof Error && error.message.includes(name)
      );
    })
  );
});
