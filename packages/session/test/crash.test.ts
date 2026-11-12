import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { phase } from "@learning-harness/phases";
import type { RecordView } from "@learning-harness/record";
import { RecordSaveError } from "@learning-harness/record";
import { history } from "../src/history.ts";
import { SessionAccessError } from "../src/index.ts";
import { drive, journeyReusingCallIds } from "./journey.ts";
import {
  afterEachSave,
  askArgs,
  create,
  failSave,
  id,
  labsDirectory,
  pending,
  record,
  sessionFile,
  settled,
  start,
} from "./support.ts";

interface Expected {
  readonly pending: number;
  readonly phase: "probe" | "plan" | "teach";
  readonly recovery: "none" | "continue-required" | "teacher-pending";
}

const probing = (open: number): Expected => ({
  pending: open,
  phase: "probe",
  recovery: "none",
});
const interrupted: Expected = {
  pending: 0,
  phase: "probe",
  recovery: "continue-required",
};
/** Concluded, the teacher not yet run: reopening offers an explicit Continue to the teacher. */
const teacherPending: Expected = {
  pending: 0,
  phase: "plan",
  recovery: "teacher-pending",
};
const teaching = (recovery: Expected["recovery"]): Expected => ({
  pending: 0,
  phase: "plan",
  recovery,
});

const reloadAfterEachSave: readonly (readonly [string, Expected])[] = [
  ["create", probing(0)],
  ["accept the first message", interrupted],
  ["first question", probing(1)],
  ["settle", probing(1)],
  ["accept the answer", interrupted],
  ["goal question", probing(1)],
  ["settle", probing(1)],
  ["accept the answer", interrupted],
  ["question with probe_done in its batch", probing(1)],
  ["probe_done refusal", probing(1)],
  ["settle", probing(1)],
  ["accept the answer", interrupted],
  ["bare probe_done call", interrupted],
  ["successful conclusion", teacherPending],
  ["closing sentence", teacherPending],
  ["settle with the handoff", teacherPending],
  ["automatic teacher handoff", teaching("continue-required")],
  ["teacher reply", teaching("continue-required")],
  ["settle the teacher turn", teaching("none")],
];

function summary(view: RecordView, recovery: string): Expected {
  return {
    pending: pending(view).length,
    phase: phase(view).kind,
    recovery:
      recovery === "none" || recovery === "teacher-pending"
        ? recovery
        : "continue-required",
  };
}

async function captureJourney(
  t: test.TestContext
): Promise<{ readonly snapshots: string[]; readonly final: RecordView }> {
  const snapshots: string[] = [];
  const { sessions } = await start(t, journeyReusingCallIds());
  const stop = afterEachSave(t, async (path) => {
    snapshots.push(await readFile(path, "utf8"));
  });
  const session = await create(sessions);
  assert.equal(await drive(session), "done");
  stop();
  await sessions.close();
  return { final: session.view().record, snapshots };
}

test("a crash after each save of the journey reloads to the crash table's state, and Continue appears only after an interrupted turn or a pending teacher handoff", async (t) => {
  const { final, snapshots } = await captureJourney(t);
  assert.equal(snapshots.length, reloadAfterEachSave.length);
  const savedIds = final.entries.map((entry) => entry.id);
  await Promise.all(
    snapshots.map(async (text, index) => {
      const [label, expected] = reloadAfterEachSave[index] ?? [];
      assert.ok(label && expected);
      const labs = await labsDirectory(t);
      await mkdir(dirname(sessionFile(labs, final.id)), { recursive: true });
      await writeFile(sessionFile(labs, final.id), text);
      // Continue ends on a card: a tool-less prober reply right after an answer or a tool
      // result would stall the probe and be nudged (stall.ts).
      const { scripted, sessions } = await start(
        t,
        [
          fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
            stopReason: "toolUse",
          }),
        ],
        labs
      );
      const session = await sessions.open(final.id);
      const view = session.view();
      assert.deepEqual(
        summary(view.record, view.recovery.kind),
        expected,
        label
      );
      const kept = view.record.entries.filter(
        (entry) =>
          !(
            entry.id.startsWith("interrupted:") ||
            entry.id.startsWith("handoff:")
          )
      );
      assert.deepEqual(
        kept.map((entry) => entry.id),
        savedIds.filter((entryId) =>
          kept.some((entry) => entry.id === entryId)
        ),
        `${label}: reload keeps a prefix of the saved facts`
      );
      assert.equal(
        session.teacherHandoff() !== null,
        expected.phase === "plan",
        label
      );
      assert.equal(
        scripted.remainingResponses(),
        1,
        `${label}: opening never runs the model`
      );
      if (expected.recovery !== "none") {
        const resumed = await session.submit({
          action: { kind: "continue" },
          id: id(`continue-${index}`),
        });
        await settled(session);
        assert.equal(resumed.kind, "accepted", label);
        assert.equal(scripted.remainingResponses(), 0, label);
        assert.deepEqual(session.view().recovery, { kind: "none" }, label);
        assert.equal(session.view().record.turn.kind, "settled", label);
      }
    })
  );
});

for (const outcome of ["unchanged", "unknown"] as const) {
  test(`a failed save (${outcome}) closes the session, publishes nothing unsaved, and reopening reads the disk`, async (t) => {
    const { final, snapshots } = await captureJourney(t);
    for (let at = 2; at <= snapshots.length; at += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: each subtest patches process-wide fs functions, so they run one at a time.
      await t.test(
        `save ${at}: ${reloadAfterEachSave[at - 1]?.[0]}`,
        async (st) => {
          const { sessions } = await start(st, journeyReusingCallIds());
          const session = await create(sessions);
          failSave(st, at - 1, outcome);
          const feed = await session.watch();
          const events = record(feed);
          assert.equal(await drive(session), "closed");
          const seen = await events;
          assert.equal(seen.at(-1)?.type, "error");
          await assert.rejects(session.watch(), RecordSaveError);

          const reopened = await sessions.open(final.id);
          assert.notEqual(reopened, session);
          const survived = outcome === "unchanged" ? at - 1 : at;
          const expected = reloadAfterEachSave[survived - 1]?.[1];
          const view = reopened.view();
          assert.deepEqual(summary(view.record, view.recovery.kind), expected);
          const onDisk = new Map(
            history(view.record).map((item) => [item.id, item])
          );
          for (const event of seen) {
            if (event.type === "message_end") {
              assert.ok(
                onDisk.has(event.item.id),
                `${event.item.id} was saved before it was published`
              );
            }
          }
        }
      );
    }
  });
}

test("a retried command whose save outcome was unknown returns its receipt after reopening and starts no run", async (t) => {
  const { sessions, scripted } = await start(t, journeyReusingCallIds());
  const session = await create(sessions);
  failSave(t, 1, "unknown");
  const command = {
    action: { kind: "message", text: "Start this lab." },
    id: id("m1"),
  } as const;
  await assert.rejects(
    session.submit(command),
    (error) =>
      error instanceof SessionAccessError &&
      error.reason === "store-unavailable" &&
      error.cause instanceof RecordSaveError &&
      error.cause.outcome === "unknown"
  );
  const reopened = await sessions.open(session.id);
  const retried = await reopened.submit(command);
  assert.equal(retried.kind, "accepted");
  assert.ok(retried.kind === "accepted" && retried.replay);
  assert.equal(scripted.remainingResponses(), journeyReusingCallIds().length);
  assert.equal(reopened.view().recovery.kind, "continue-required");
});
