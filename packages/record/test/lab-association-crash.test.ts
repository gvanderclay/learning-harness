import assert from "node:assert/strict";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { openStore, RecordSaveError } from "../src/index.ts";
import {
  createHistorical,
  labsDirectory,
  removeLabs,
  submit,
} from "./support.ts";

test("an association save failure leaves no receipt/material; reopening permits exact explicit retry", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root, join(root, "../learning"));
  const record = await createHistorical(store, root, {
    createId: "association-crash",
    mechanics: "choice",
  });
  const path = join(root, "../learning", "lessons", `${record.view().id}.json`);
  const temp = `${path}.${process.pid}.tmp`;
  const before = await readFile(path, "utf8");
  await writeFile(
    join(root, "cache-stampede", "spec.md"),
    "Exact first snapshot."
  );
  await mkdir(temp);
  await assert.rejects(
    submit(record, "choose", { kind: "use-lab", lab: "cache-stampede" }),
    RecordSaveError
  );
  assert.equal(await readFile(path, "utf8"), before);
  assert.equal(record.view().lab, undefined);
  assert.deepEqual(record.view().entries, []);
  await rmdir(temp);
  await store.close();
  const reopenedStore = await openStore(root, join(root, "../learning"));
  t.after(() => reopenedStore.close());
  const reopened = await reopenedStore.open(record.view().id);
  assert.ok(reopened);
  const accepted = await submit(reopened.record, "choose", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  assert.equal(accepted.view.lab, "cache-stampede");
  assert.equal(accepted.view.entries.length, 1);
  const raw = JSON.parse(await readFile(path, "utf8"));
  assert.equal(raw.commands.length, 1);
  assert.equal(raw.association.spec, "Exact first snapshot.");
});
