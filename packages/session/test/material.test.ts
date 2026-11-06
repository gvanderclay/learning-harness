import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { openStore } from "@learning-harness/record";
import {
  create,
  lab,
  labsDirectory,
  send,
  sessionFile,
  start,
} from "./support.ts";

const selectedSpec = `# Selected lab

## Goal
Understand concurrent misses.

## Crux
Expiry fans out.

## Expert model
Selected expert model stays in context.

## Predictions
Selected prediction stays in context.

## Results
Selected result stays in context.

## Starting point
Selected starting point stays in context.
`;

const siblingMaterial =
  /SIBLING-ONLY-SECRET|Floor: cache hits|earlier labs recorded|No earlier lab/u;

test("new-session material and the first request contain the whole selected spec, with no sibling material", async (t) => {
  const labs = await labsDirectory(t);
  await writeFile(join(labs, lab, "spec.md"), selectedSpec);
  await mkdir(join(labs, "another-lab"));
  await writeFile(
    join(labs, "another-lab", "spec.md"),
    "# Sibling\n\n## Starting point\n\nSIBLING-ONLY-SECRET\n"
  );
  const expected = `This session works on the lab ${lab}. Its spec, ${lab}/spec.md:\n\n${selectedSpec.trim()}`;
  const { scripted, sessions } = await start(
    t,
    [
      (context) => {
        const [, material] = context.messages;
        assert.ok(material?.role === "user");
        assert.equal(material.content, expected);
        assert.doesNotMatch(JSON.stringify(context.messages), siblingMaterial);
        return fauxAssistantMessage("What is your aim for this lab?");
      },
    ],
    labs
  );
  const session = await create(sessions);
  const [material] = session.view().record.entries;
  assert.ok(material?.kind === "user" && material.origin === "lab-material");
  assert.equal(material.message.content, expected);
  await send(session, "start", { kind: "message", text: "Start this lab." });
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(
    await readFile(join(labs, lab, "spec.md"), "utf8"),
    selectedSpec
  );
});

test("reopening preserves historic material, including earlier-lab notes, without rebuilding it", async (t) => {
  const labs = await labsDirectory(t);
  const store = await openStore(labs);
  const historicMaterial =
    "Historic selected spec\n\nStarting points that earlier labs recorded:\n\nFloor: cache hits. Ceiling: eviction.";
  const record = await store.create({
    createId: "historic",
    initialMaterial: () => Promise.resolve(historicMaterial),
    lab,
    mechanics: "choice",
  });
  const view = record.view();
  await store.close();
  const file = sessionFile(labs, view.id);
  const before = await readFile(file, "utf8");
  await writeFile(join(labs, lab, "spec.md"), selectedSpec);
  const { scripted, sessions } = await start(t, [], labs);
  const reopened = await sessions.open(view.id);
  assert.deepEqual(reopened.view().record, view);
  assert.equal(await readFile(file, "utf8"), before);
  assert.equal(scripted.remainingResponses(), 0);
});
