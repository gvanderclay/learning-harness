import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  afterEachSave,
  answer,
  create,
  doneArgs,
  id,
  labsDirectory,
  pending,
  probeArgs,
  send,
  sessionFile,
  start,
} from "./support.ts";

test("post-conclusion crash must not recover an unanswerable question or incomplete handoff", async (t) => {
  const checkpoints: string[] = [];
  const { sessions } = await start(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", doneArgs, { id: "done" }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(
      fauxToolCall("probe", probeArgs, { id: "closing-question" }),
      { stopReason: "toolUse" }
    ),
  ]);
  const session = await create(sessions);
  const stop = afterEachSave(t, async (savedPath) => {
    checkpoints.push(await readFile(savedPath, "utf8"));
  });
  await send(session, "start", { kind: "message", text: "Start." });
  stop();
  assert.deepEqual(pending(session.view().record), []);
  assert.ok(session.teacherHandoff());

  const checkpoint = checkpoints.find((text) => {
    const saved = JSON.parse(text);
    const last = saved.entries.at(-1);
    return (
      last?.kind === "assistant" &&
      last.message.content.some(
        (block: { type: string; id?: string }) =>
          block.type === "toolCall" && block.id === "closing-question"
      )
    );
  });
  assert.ok(
    checkpoint,
    "capture the actual assistant rename before the refusal save"
  );
  const labs = await labsDirectory(t);
  const path = sessionFile(labs, session.id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, checkpoint);
  const { sessions: later, scripted } = await start(
    t,
    [fauxAssistantMessage("must never automatically run")],
    labs
  );
  const restored = await later.open(session.id);
  const [card] = pending(restored.view().record);
  const answerOutcome = card
    ? await restored.submit({
        action: answer(card, ["many"]),
        id: id("answer"),
      })
    : null;
  const continueOutcome = await restored.submit({
    action: { kind: "continue" },
    id: id("continue"),
  });
  const handoff = restored.teacherHandoff();
  assert.ok(handoff);
  const missingResults = handoff.messages.flatMap((message, index) =>
    message.role === "assistant"
      ? message.content.flatMap((block) =>
          block.type === "toolCall" &&
          !handoff.messages
            .slice(index + 1)
            .some(
              (result) =>
                result.role === "toolResult" && result.toolCallId === block.id
            )
            ? [block.id]
            : []
        )
      : []
  );
  t.diagnostic(
    JSON.stringify({
      answerOutcome,
      continueOutcome,
      handoffMissingResults: missingResults,
      providerResponsesUnused: scripted.remainingResponses(),
      recoveredPending: pending(restored.view().record),
      recovery: restored.view().recovery,
    })
  );
  assert.deepEqual(
    { missingResults, pending: pending(restored.view().record) },
    { missingResults: [], pending: [] },
    "a saved conclusion must recover teacher-ready with every later refused question closed"
  );
});

test("Sessions.close must end already-waiting session feeds", async (t) => {
  const { sessions } = await start(t, []);
  const session = await create(sessions);
  const feed = await session.watch();
  t.after(() => feed.close());
  const iterator = feed.events[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.type, "snapshot");
  assert.equal((await iterator.next()).value?.type, "agent_end");
  const waiting = iterator.next();
  await sessions.close();
  const result = await Promise.race([
    waiting.then((next) => (next.done ? "closed" : "event")),
    delay(100).then(() => "still waiting"),
  ]);
  assert.equal(
    result,
    "closed",
    "closing the manager must release its owned subscriber and settle its reader"
  );
});
