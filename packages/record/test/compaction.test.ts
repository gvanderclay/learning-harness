import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { compactionProblems } from "../src/compaction.ts";
import {
  activeCompaction,
  type Compaction,
  canContinue,
  decodeFile,
  openStore,
  planFromMermaid,
  prefixView,
  type RecordHandle,
  type TurnId,
} from "../src/index.ts";
import {
  assistant,
  call,
  crashAndReopen,
  createRecord,
  end,
  labsDirectory,
  probeArgs,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
  submit,
} from "./support.ts";

const STALE = /stale/u;
const BOUNDARY = /boundary/u;
const NON_ADVANCING = /non-advancing/u;
const AS_OF_ENTRY_ID = /asOfEntryId/u;

function checkpoint(
  record: RecordHandle,
  turn: TurnId,
  firstKeptEntryId: string
): Compaction {
  const after = record.view().entries.at(-1);
  assert.ok(after);
  return {
    afterEntryId: after.id,
    calls: [],
    id: "checkpoint",
    model: { api: "faux", id: "faux", provider: "faux", thinking: "off" },
    result: {
      firstKeptEntryId,
      kind: "complete",
      summary: "Private teaching continuity.",
    },
    timestamp: 40,
    tokensBefore: 150_001,
    turn,
  };
}

test("crash after checkpoint commit before a foreground reply preserves checkpoint and explicit Continue, without rewriting entries", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  const record = await createRecord(store, labs);
  const first = await send(record, "first", "Learn caches.");
  await end(record, first, "old", assistant("Old explanation."));
  await settle(record, first);
  const turn = await send(record, "next", "Go on.");
  const { entries } = record.view();
  const kept = entries.at(-1);
  assert.ok(kept);
  const saved = checkpoint(record, turn, kept.id);
  await record.commit({
    compaction: saved,
    kind: "compaction",
    revision: record.view().revision,
  });
  assert.deepEqual(record.view().entries, entries);
  const reopened = await crashAndReopen(store, labs, record.view().id);
  t.after(() => reopened.store.close());
  assert.equal(reopened.record.view().turn.kind, "interrupted");
  assert.equal(canContinue(reopened.record.view()), true);
  assert.deepEqual(reopened.record.view().compactions, [saved]);
  assert.deepEqual(reopened.record.view().entries, entries);
  const decoded = decodeFile(
    JSON.parse(await readFile(sessionPath(labs, record.view().id), "utf8"))
  );
  assert.deepEqual(decoded.compactions, [saved]);
});

test("checkpoint keeps an exact pending question and key across repair, and cannot discard one", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  const record = await createRecord(store, labs);
  const turn = await send(record, "first", "Learn caches.");
  await end(
    record,
    turn,
    "question",
    assistant([call("probe", probeArgs, "q")])
  );
  const saved = checkpoint(record, turn, "question");
  const future = {
    id: "future-input",
    kind: "user" as const,
    message: { content: "Continue.", role: "user" as const, timestamp: 30 },
    origin: "learner" as const,
  };
  const invalid: Compaction = {
    ...saved,
    afterEntryId: future.id,
    result: {
      firstKeptEntryId: future.id,
      kind: "complete",
      summary: "Would hide the pending question.",
    },
  };
  assert.ok(
    compactionProblems([...record.view().entries, future], [invalid]).includes(
      "compaction discards a pending question"
    )
  );
  await record.commit({
    compaction: saved,
    kind: "compaction",
    revision: record.view().revision,
  });
  const question = record.view().questions;
  const reopened = await crashAndReopen(store, labs, record.view().id);
  t.after(() => reopened.store.close());
  assert.deepEqual(reopened.record.view().questions, question);
  assert.equal(reopened.record.view().questions[0]?.kind, "pending");
  assert.equal(canContinue(reopened.record.view()), false);
  assert.equal(
    activeCompaction(reopened.record.view().compactions)?.id,
    saved.id
  );
});

test("checkpoint validation rejects stale snapshots, unknown ids, tool-result cuts and non-advancing cuts", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await createRecord(store, labs);
  const turn = await send(record, "first", "Learn caches.");
  const tool = call("read", { path: "/fixture" }, "read");
  await end(record, turn, "call", assistant([tool]));
  await end(record, turn, "result", result(tool));
  const valid = checkpoint(record, turn, "call");
  await assert.rejects(
    record.commit({ compaction: valid, kind: "compaction", revision: 0 }),
    STALE
  );
  for (const firstKeptEntryId of ["missing", "result"]) {
    const compaction: Compaction = {
      ...valid,
      result: { firstKeptEntryId, kind: "complete", summary: "summary" },
    };
    // biome-ignore lint/performance/noAwaitInLoops: each mutation checks the same owned record revision.
    await assert.rejects(
      record.commit({
        compaction,
        kind: "compaction",
        revision: record.view().revision,
      }),
      BOUNDARY
    );
  }
  await record.commit({
    compaction: valid,
    kind: "compaction",
    revision: record.view().revision,
  });
  await assert.rejects(
    record.commit({
      compaction: { ...valid, id: "again" },
      kind: "compaction",
      revision: record.view().revision,
    }),
    NON_ADVANCING
  );
});

test("v2 checkpoints decode without frozen state but reject a state without asOfEntryId", async (t) => {
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await createRecord(store, labs);
  const turn = await send(record, "start", "Learn caches.");
  await end(record, turn, "old", assistant("Earlier context."));
  const saved = checkpoint(record, turn, "old");
  await record.commit({
    compaction: saved,
    kind: "compaction",
    revision: record.view().revision,
  });
  const file = JSON.parse(
    await readFile(sessionPath(labs, record.view().id), "utf8")
  );
  assert.equal(
    decodeFile(file).version,
    2,
    "old checkpoints need no migration"
  );
  file.compactions[0].result.state = { text: "State without its boundary." };
  assert.throws(() => decodeFile(file), AS_OF_ENTRY_ID);
  file.compactions[0].result.state = {
    asOfEntryId: record.view().entries[0]?.id,
    text: "Exact prefix state.",
  };
  assert.deepEqual(
    decodeFile(file).compactions?.[0]?.result,
    file.compactions[0].result
  );
});

test("prefix view rebuilds plan, conclusion and pending questions without later lab or handoff facts", async (t) => {
  assert.equal(
    typeof prefixView,
    "function",
    "record exports one pure prefix projection"
  );
  const labs = await labsDirectory();
  t.after(() => removeLabs(labs));
  const store = await openStore(labs, join(labs, "../learning"));
  t.after(() => store.close());
  const record = await createRecord(store, labs);
  const turn = await send(record, "goal", "Learn caches.");
  const assessment = { strands: [] };
  const done = call("probe_done", { assessment }, "done");
  await end(record, turn, "done-call", assistant([done]));
  await end(
    record,
    turn,
    "done-result",
    result(done, {
      details: {
        event: {
          assessment,
          id: "conclusion",
          source: { assistantId: "done-call", ordinal: 0 },
          type: "probe-concluded",
        },
        ok: true,
      },
    })
  );
  await settle(record, turn);
  await record.commit({ kind: "teacher-handoff", now: 30 });
  const teacher = record.view().turn;
  assert.ok(teacher.kind === "unfinished");
  const map = call(
    "plan_init",
    { mermaid: "graph TD\na[First] --> b[Second]" },
    "map"
  );
  await end(record, teacher.id, "map-call", assistant([map]));
  await end(
    record,
    teacher.id,
    "map-result",
    result(map, {
      details: planFromMermaid("graph TD\na[First] --> b[Second]"),
    })
  );
  const question = call(
    "quiz",
    { ...probeArgs, nodeId: "a", type: "predict" },
    "quiz"
  );
  await end(record, teacher.id, "quiz-call", assistant([question]));
  const beforeAnswer = record.view();
  const [pending] = beforeAnswer.questions;
  assert.ok(pending?.kind === "pending");
  await settle(record, teacher.id);
  const answered = await submit(record, "answer", {
    answer: {
      confidence: 80,
      dontKnow: false,
      kind: "submit",
      values: ["many"],
    },
    kind: "answer",
    question: pending.entry.id,
  });
  assert.ok(answered.kind === "accepted");
  const full = record.view();
  const prefix = prefixView(full, beforeAnswer.entries.length - 1);
  assert.deepEqual(
    prefix.questions,
    beforeAnswer.questions,
    "answer in retained tail does not change pending prefix status"
  );
  assert.deepEqual(prefix.currentPlan, beforeAnswer.currentPlan);
  assert.deepEqual(prefix.phaseEvents, beforeAnswer.phaseEvents);
  assert.deepEqual(prefixView(full, 0).phaseEvents, []);
  assert.equal(prefixView(full, 0).currentPlan, null);
  assert.deepEqual(prefixView(full, 0).teacherHandoff, {
    kind: "none",
  });
  const conclusionAt = full.entries.findIndex(
    (entry) => entry.id === "done-result"
  );
  assert.deepEqual(prefixView(full, conclusionAt).teacherHandoff, {
    automatic: false,
    conclusionId: "conclusion",
    kind: "pending",
  });
  assert.deepEqual(
    prefix.teacherHandoff,
    full.teacherHandoff,
    "consuming teacher turn already appeared in prefix"
  );
  const material = {
    id: "material",
    kind: "user" as const,
    message: {
      content: "Saved lab material.",
      role: "user" as const,
      timestamp: 60,
    },
    origin: "lab-material" as const,
  };
  const withLab = {
    ...full,
    entries: [...full.entries, material],
    lab: "cache-stampede",
  };
  assert.equal(prefixView(withLab, full.entries.length - 1).lab, undefined);
  assert.equal(prefixView(withLab, full.entries.length).lab, "cache-stampede");
});
