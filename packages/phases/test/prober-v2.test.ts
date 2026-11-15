import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { loadProberV2Prompt } from "../src/index.ts";

const directory = join(import.meta.dirname, "../prompts");
const names = [
  "00-common.md",
  "10-probing.md",
  "20-sources-and-brief.md",
  "30-question-check.md",
  "40-finishing.md",
];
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
