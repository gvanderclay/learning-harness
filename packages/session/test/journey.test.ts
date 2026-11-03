import assert from "node:assert/strict";
import { test } from "node:test";
import type { StreamEvent } from "@learning-harness/contract";
import { faux } from "@learning-harness/models";
import { phase } from "@learning-harness/phases";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import { drive, journeyReusingCallIds } from "./journey.ts";
import {
  assessment,
  create,
  id,
  promptsDirectory,
  record,
  spec,
  start,
} from "./support.ts";

function segments(events: readonly StreamEvent[]): StreamEvent[][] {
  const found: StreamEvent[][] = [];
  let current: StreamEvent[] | undefined;
  for (const event of events) {
    if (event.type === "agent_start") {
      current = [];
    }
    current?.push(event);
    if (event.type === "agent_end" && current) {
      found.push(current);
      current = undefined;
    }
  }
  return found;
}

test("a faux journey probes, refuses then accepts probe_done, reaches teacher-ready and reopens with the same history", async (t) => {
  const { labs, scripted, sessions } = await start(t, journeyReusingCallIds());
  const session = await create(sessions);
  const [material] = session.view().record.entries;
  assert.ok(material?.kind === "user" && material.origin === "lab-material");
  assert.equal(typeof material.message.content, "string");
  assert.ok(String(material.message.content).includes(spec.trim()));
  assert.ok(
    String(material.message.content).includes(
      "Floor: cache hits. Ceiling: eviction."
    )
  );
  assert.ok(!String(material.message.content).includes("None yet."));

  const feed = await session.watch();
  const events = record(feed);
  assert.equal(await drive(session), "done");
  feed.close();
  assert.equal(scripted.remainingResponses(), 0);

  const view = session.view().record;
  assert.equal(phase(view).kind, "plan");
  assert.deepEqual(session.view().recovery, { kind: "none" });
  assert.deepEqual(
    view.questions.map((state) => [state.entry.face.kind, state.kind]),
    [
      ["probe", "answered"],
      ["ask", "answered"],
      ["probe", "answered"],
    ]
  );
  const refusal = view.entries.find(
    (entry) => entry.kind === "tool" && entry.message.toolName === "probe_done"
  );
  assert.ok(refusal?.kind === "tool");
  assert.deepEqual(refusal.message.details, {
    error:
      "A question is still open — resolve it (or let him answer) before concluding the probe. " +
      "probe_done only fires with no question outstanding.",
    ok: false,
  });
  const assistants = view.entries.filter((entry) => entry.kind === "assistant");
  const [conclusion] = view.phaseEvents;
  assert.equal(view.phaseEvents.length, 1);
  assert.deepEqual(conclusion?.assessment, assessment);
  assert.deepEqual(conclusion?.source, {
    assistantId: assistants[3]?.id,
    ordinal: 0,
  });
  assert.deepEqual(
    view.entries.slice(-2).map((entry) => entry.kind),
    ["assistant", "probe-handoff"]
  );
  const handoff = session.teacherHandoff();
  assert.ok(handoff);
  assert.equal(handoff.messages.at(-1)?.role, "user");
  assert.ok(handoff.messages.every((message) => message.role !== "system"));
  assert.deepEqual(
    await session.submit({
      action: { kind: "message", text: "Teach me." },
      id: id("m2"),
    }),
    { kind: "refused", reason: "teacher-boundary" }
  );

  const seen = await events;
  assert.equal(seen[0]?.type, "snapshot");
  const turns = segments(seen);
  assert.equal(turns.length, 4);
  for (const turn of turns) {
    const lastSave = turn.findLastIndex(
      (event) => event.type === "message_end"
    );
    const firstLate = turn.findIndex(
      (event) => event.type === "question" || event.type === "teacher_ready"
    );
    assert.ok(firstLate === -1 || firstLate > lastSave);
  }
  assert.deepEqual(
    turns.map((turn) =>
      turn.flatMap((event) =>
        event.type === "question" ? [event.question.kind] : []
      )
    ),
    [["probe"], ["ask"], ["probe"], []]
  );
  assert.equal(turns[3]?.at(-2)?.type, "teacher_ready");
  const closing = assistants.at(-1);
  assert.ok(closing);
  assert.equal(
    turns[3]
      ?.flatMap((event) =>
        event.type === "text_delta" && event.messageId === closing.id
          ? [event.text]
          : []
      )
      .join(""),
    "Your edge is bracketed. The teacher plans from here."
  );
  const published = new Map(
    seen.flatMap((event) =>
      event.type === "message_end" ? [[event.item.id, event.item] as const] : []
    )
  );
  assert.deepEqual([...published.values()], [...history(view)]);

  await sessions.close();
  const reopened = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  });
  t.after(() => reopened.close());
  const restored = await reopened.open(session.id);
  assert.deepEqual(restored.view().record, view);
  assert.deepEqual(history(restored.view().record), history(view));
  assert.deepEqual(restored.teacherHandoff(), handoff);
  const replay = await restored.watch();
  const first = await replay.events[Symbol.asyncIterator]().next();
  replay.close();
  assert.ok(first.value?.type === "snapshot");
  assert.deepEqual(first.value.snapshot.history, [...history(view)]);
});
