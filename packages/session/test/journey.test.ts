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
  promptsDirectory,
  record,
  start,
} from "./support.ts";

function segments(events: readonly StreamEvent[]): StreamEvent[][] {
  const found: StreamEvent[][] = [];
  let current: StreamEvent[] | undefined;
  for (const event of events) {
    if (event.type === "agent_start") {
      // The automatic handoff starts the teacher's turn before the prober's run ends.
      if (current) {
        found.push(current);
      }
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

test("a faux journey probes, refuses then accepts probe_done, hands off to the teacher and reopens with the same history", async (t) => {
  const { labs, scripted, sessions } = await start(t, journeyReusingCallIds());
  const session = await create(sessions);
  assert.deepEqual(session.view().record.entries, []);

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
    view.entries.slice(-3).map((entry) => entry.kind),
    ["assistant", "probe-handoff", "assistant"]
  );
  const handoff = session.teacherHandoff();
  assert.ok(handoff);
  assert.equal(handoff.messages.at(-2)?.role, "user");
  assert.equal(handoff.messages.at(-1)?.role, "assistant");
  assert.ok(handoff.messages.every((message) => message.role !== "system"));

  const seen = await events;
  assert.equal(seen[0]?.type, "snapshot");
  const turns = segments(seen);
  assert.equal(turns.length, 5);
  assert.equal(
    turns[3]?.some((event) => event.type === "agent_end"),
    false,
    "the concluding turn hands off before its run ends"
  );
  for (const turn of turns) {
    const lastSave = turn.findLastIndex(
      (event) => event.type === "message_end"
    );
    const firstLate = turn.findIndex((event) => event.type === "question");
    assert.ok(firstLate === -1 || firstLate > lastSave);
  }
  assert.deepEqual(
    turns.map((turn) =>
      turn.flatMap((event) =>
        event.type === "question" ? [event.question.kind] : []
      )
    ),
    [["probe"], ["ask"], ["probe"], [], []]
  );
  const closing = assistants.at(-2);
  assert.ok(closing);
  assert.equal(
    turns[3]
      ?.flatMap((event) =>
        event.type === "text_delta" && event.messageId === closing.id
          ? [event.text]
          : []
      )
      .join(""),
    "Your starting-point assessment is saved."
  );
  const teacher = assistants.at(-1);
  assert.ok(teacher);
  assert.equal(
    turns[4]
      ?.flatMap((event) =>
        event.type === "text_delta" && event.messageId === teacher.id
          ? [event.text]
          : []
      )
      .join(""),
    "Let's plan from your starting point."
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
