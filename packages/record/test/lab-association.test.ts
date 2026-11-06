import assert from "node:assert/strict";
import { mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { openStore, RecordAccessError } from "../src/index.ts";
import { associatedLabMaterial } from "../src/lab-material.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  send,
  settle,
  submit,
} from "./support.ts";

test("contained readLab returns exact spec and is read-only; missing, traversal and escaped symlinks are refused", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root);
  t.after(() => store.close());
  const spec = "  # Cache\n\n## Goal\nUnderstand expiry.\n ";
  await writeFile(join(root, "cache-stampede", "spec.md"), spec);
  assert.deepEqual(await store.readLab("cache-stampede"), {
    id: "cache-stampede",
    spec,
  });
  const learning = await store.createLearning({
    createId: "read",
    mechanics: "choice",
  });
  const before = learning.view();
  await store.readLab("cache-stampede");
  assert.equal(learning.view(), before);
  await Promise.all(
    ["../cache-stampede", "no-such-lab", ".", ".."].map((lab) =>
      assert.rejects(store.readLab(lab), RecordAccessError)
    )
  );
  const outside = await labsDirectory();
  t.after(() => removeLabs(outside));
  await writeFile(join(outside, "outside-spec.md"), "private");
  await rm(join(root, "cache-stampede", "spec.md"));
  await symlink(
    join(outside, "outside-spec.md"),
    join(root, "cache-stampede", "spec.md")
  );
  await assert.rejects(store.readLab("cache-stampede"), RecordAccessError);
  await rm(join(root, "cache-stampede", "spec.md"));
  await mkdir(join(root, "cache-stampede", "spec.md"));
  await assert.rejects(store.readLab("cache-stampede"), RecordAccessError);
  await symlink(join(outside, "cache-stampede"), join(root, "escape"));
  await assert.rejects(store.readLab("escape"), RecordAccessError);
});

test("use-lab atomically keeps stable neutral identity, exact material and one association; replay needs no current spec", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root);
  const record = await store.createLearning({
    createId: "associate",
    mechanics: "choice",
  });
  const { id } = record.view();
  const path = join(root, ".learning-harness", "sessions", `${id}.json`);
  const spec = "\n# Cache\nExact raw supplied snapshot.\n ";
  await writeFile(join(root, "cache-stampede", "spec.md"), spec);
  const accepted = await submit(record, "choose", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  assert.equal(accepted.view.kind, "learning");
  assert.equal(accepted.view.lab, "cache-stampede");
  assert.equal(accepted.view.id, id);
  const material = accepted.view.entries.filter(
    (e) => e.kind === "user" && e.origin === "lab-material"
  );
  assert.equal(material.length, 1);
  assert.ok(material[0]?.kind === "user");
  assert.equal(
    material[0].message.content,
    associatedLabMaterial("cache-stampede", spec)
  );
  const raw = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(raw.association, {
    lab: "cache-stampede",
    materialEntryId: "lab-material:choose",
    spec,
  });
  assert.equal(raw.commands.length, 1);
  await rm(join(root, "cache-stampede", "spec.md"));
  // Replay succeeds even while the original run is still busy, before all I/O and gates.
  const replay = await submit(record, "choose", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(replay.kind === "accepted" && replay.startTurn === null);
  assert.deepEqual(replay.receipt, accepted.receipt);
  assert.equal(replay.view.revision, accepted.view.revision);
  assert.deepEqual(
    await submit(record, "choose", { kind: "use-lab", lab: "other" }),
    { kind: "conflict", reason: "id-reused" }
  );
  await settle(record, accepted.startTurn);
  const repeated = await submit(record, "same-lab-again", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(repeated.kind === "accepted" && repeated.startTurn === null);
  assert.equal(
    record
      .view()
      .entries.filter((e) => e.kind === "user" && e.origin === "lab-material")
      .length,
    1
  );
  await store.close();
  const reopened = await openStore(root);
  t.after(() => reopened.close());
  const opened = await reopened.open(id);
  assert.ok(opened);
  assert.equal(opened.record.view().lab, "cache-stampede");
  assert.equal(opened.record.view().kind, "learning");
  assert.equal(opened.record.view().id, id);
  const after = await submit(opened.record, "choose", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(after.kind === "accepted" && after.startTurn === null);
  assert.deepEqual(after.receipt, accepted.receipt);
  assert.equal((await reopened.listLearning()).learningSessions[0]?.id, id);
});

test("busy, pending, legacy and second-lab gates refuse without reading unsafe/missing material or changing records", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root);
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "gates",
    mechanics: "choice",
  });
  const turn = await send(record, "open", "Understand cache expiry");
  const busy = record.view();
  assert.deepEqual(
    await submit(record, "busy", { kind: "use-lab", lab: "nonexistent" }),
    { kind: "conflict", reason: "busy" }
  );
  assert.equal(record.view(), busy);
  await end(record, turn, "q", assistant([call("probe", probeArgs, "q")]));
  await settle(record, turn);
  const pending = record.view();
  assert.deepEqual(
    await submit(record, "pending", { kind: "use-lab", lab: "nonexistent" }),
    { kind: "conflict", reason: "pending-question" }
  );
  assert.equal(record.view(), pending);
  const [q] = pending.questions;
  assert.ok(q);
  const answer = await submit(record, "skip", {
    answer: { kind: "skip" },
    kind: "answer",
    question: q.entry.id,
  });
  assert.ok(answer.kind === "accepted" && answer.startTurn);
  await settle(record, answer.startTurn);
  await writeFile(join(root, "cache-stampede", "spec.md"), "Exact spec");
  const attach = await submit(record, "attach", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(attach.kind === "accepted" && attach.startTurn);
  await settle(record, attach.startTurn);
  const associated = record.view();
  assert.deepEqual(
    await submit(record, "different", {
      kind: "use-lab",
      lab: "missing-second",
    }),
    { kind: "conflict", reason: "lab-already-associated" }
  );
  assert.equal(record.view(), associated);
  const legacy = await createRecord(store);
  assert.deepEqual(
    await submit(legacy, "legacy", { kind: "use-lab", lab: "missing" }),
    { kind: "conflict", reason: "not-learning" }
  );
});

test("missing spec leaves acceptance absent and the handle usable for a later explicit retry", async (t) => {
  const root = await labsDirectory();
  t.after(() => removeLabs(root));
  const store = await openStore(root);
  t.after(() => store.close());
  const record = await store.createLearning({
    createId: "failure",
    mechanics: "choice",
  });
  const before = record.view();
  await assert.rejects(
    submit(record, "choose", { kind: "use-lab", lab: "cache-stampede" }),
    RecordAccessError
  );
  assert.equal(record.view(), before);
  await writeFile(join(root, "cache-stampede", "spec.md"), "Now available");
  const accepted = await submit(record, "choose", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
});
