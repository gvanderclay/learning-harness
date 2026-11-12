import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { StreamEvent } from "@learning-harness/contract";
import { Subscriber } from "../src/feed.ts";
import { history } from "../src/history.ts";
import {
  answer,
  askArgs,
  create,
  id,
  pending,
  probeArgs,
  savedText,
  send,
  settled,
  start,
} from "./support.ts";

const message = { kind: "message", text: "Start this lab." } as const;

test("a retried command id returns its receipt without acting twice; a changed payload is refused", async (t) => {
  const { labs, scripted, sessions } = await start(t, [
    fauxAssistantMessage("Hello."),
    fauxAssistantMessage("unused"),
  ]);
  const session = await create(sessions);
  const first = await send(session, "m1", message);
  assert.ok(first.kind === "accepted" && !first.replay);
  const again = await send(session, "m1", message);
  assert.deepEqual(again, { ...first, replay: true });
  assert.deepEqual(
    await session.submit({
      action: { kind: "message", text: "Other." },
      id: id("m1"),
    }),
    { kind: "refused", reason: "id-reused" }
  );
  assert.equal(scripted.remainingResponses(), 1);

  await sessions.close();
  const { sessions: later, scripted: idle } = await start(
    t,
    [fauxAssistantMessage("unused")],
    labs
  );
  const reopened = await later.open(session.id);
  assert.deepEqual(await reopened.submit({ action: message, id: id("m1") }), {
    ...first,
    replay: true,
  });
  assert.equal(idle.remainingResponses(), 1);
});

test("while a run is active a message queues, other commands are busy, and its own retry still replays", async (t) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.after(release);
  const { sessions } = await start(t, [
    async () => {
      await held;
      return fauxAssistantMessage("Done.");
    },
    fauxAssistantMessage("Reply to the queued message."),
  ]);
  const session = await create(sessions);
  const accepted = await session.submit({ action: message, id: id("m1") });
  assert.equal(accepted.kind, "accepted");
  const queued = await session.submit({ action: message, id: id("m2") });
  assert.equal(queued.kind, "accepted");
  assert.deepEqual(await session.submit({ action: message, id: id("m2") }), {
    ...queued,
    replay: true,
  });
  const actions = [
    { kind: "continue" },
    { kind: "use-lab", lab: "cache-stampede" },
    {
      answer: { kind: "skip" },
      kind: "answer",
      question: "unknown" as import("@learning-harness/questions").QuestionId,
    },
  ] as const;
  const refused = await Promise.all(
    actions.map((action) => session.submit({ action, id: id("busy") }))
  );
  assert.ok(
    refused.every(
      (outcome) => outcome.kind === "refused" && outcome.reason === "busy"
    )
  );
  assert.deepEqual(await session.submit({ action: message, id: id("m1") }), {
    ...accepted,
    replay: true,
  });
  release();
  await settled(session);
  assert.equal(session.view().record.turn.kind, "settled");
});

test("abort settles the run as aborted, keeps the learner's input, and leaves Continue explicit", async (t) => {
  let requested: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    requested = resolve;
  });
  const { scripted, sessions } = await start(t, [
    (_context, options) =>
      new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () =>
          resolve(fauxAssistantMessage("never streamed"))
        );
        requested();
      }),
    fauxAssistantMessage("Picking up again."),
  ]);
  const session = await create(sessions);
  await session.abort();
  await session.submit({ action: message, id: id("m1") });
  await reached;
  await session.abort();
  const view = session.view();
  assert.deepEqual(view.record.turn, {
    id: "turn:m1",
    kind: "settled",
    outcome: "aborted",
  });
  assert.deepEqual(view.recovery, { kind: "reply-aborted", turn: "turn:m1" });
  assert.equal(view.record.entries.at(-1)?.kind, "assistant");
  assert.deepEqual(
    history(view.record).map(
      (item) => item.kind === "text" && [item.author, item.failed]
    ),
    [
      ["learner", false],
      ["tutor", true],
    ]
  );
  assert.equal(scripted.remainingResponses(), 1);
  const resumed = await send(session, "c1", { kind: "continue" });
  assert.equal(resumed.kind, "accepted");
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(session.view().record.turn.kind, "settled");
});

test("an abort sent right after a command stops the run that command started", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage("unused"),
  ]);
  const session = await create(sessions);
  const submitted = session.submit({ action: message, id: id("m1") });
  const aborted = session.abort();
  assert.equal((await submitted).kind, "accepted");
  await aborted;
  assert.deepEqual(session.view().record.turn, {
    id: "turn:m1",
    kind: "settled",
    outcome: "aborted",
  });
  assert.equal(scripted.remainingResponses(), 1);
});

test("subscribers that never read or read slowly cannot hold up a save", async (t) => {
  const text = "The first miss fans out to the database. ".repeat(100);
  const { labs, sessions } = await start(t, [fauxAssistantMessage(text)]);
  const session = await create(sessions);
  const stalled = await session.watch();
  const slow = await session.watch();
  const slowSeen: StreamEvent[] = [];
  const done = new AbortController();
  const slowReader = (async () => {
    for await (const event of slow.events) {
      slowSeen.push(event);
      await delay(5);
      if (done.signal.aborted) {
        break;
      }
    }
  })();
  await send(session, "m1", message);
  assert.ok((await savedText(labs, session.id)).includes(text.trim()));
  assert.ok(
    slowSeen.filter((event) => event.type === "agent_end").length < 2,
    "the turn settled before the slow reader caught up"
  );
  stalled.close();
  done.abort();
  await slowReader;
});

test("a subscriber that falls too far behind is closed instead of buffering without bound", async () => {
  let closed = 0;
  const subscriber = new Subscriber(0, () => {
    closed += 1;
  });
  for (let index = 0; index <= 4096; index += 1) {
    subscriber.push({
      messageId: "m",
      mode: "append",
      text: "x",
      turnId: "t",
      type: "text_delta",
    });
  }
  assert.equal(closed, 1);
  let drained = 0;
  for await (const _event of subscriber.events) {
    drained += 1;
  }
  assert.equal(drained, 4096);
});

test("answering one of two sibling questions saves the answer without a run; the last answer starts it", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe", probeArgs, { id: "q1" }),
        fauxToolCall("ask_user_question", askArgs, { id: "q2" }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("Thanks."),
  ]);
  const session = await create(sessions);
  await send(session, "m1", message);
  const [probe, ask] = pending(session.view().record);
  assert.ok(probe && ask);
  const feed = await session.watch();
  const connected: StreamEvent[] = [];
  for await (const event of feed.events) {
    connected.push(event);
    if (event.type === "agent_end") {
      break;
    }
  }
  assert.deepEqual(
    connected.map((event) => event.type),
    ["snapshot", "question", "question", "agent_end"]
  );
  const first = await send(session, "a1", answer(probe, ["many"]));
  assert.ok(first.kind === "accepted" && first.receipt.turn === null);
  assert.equal(scripted.remainingResponses(), 1);
  assert.deepEqual(pending(session.view().record), [ask]);
  const last = await send(session, "a2", answer(ask, ["Sketch it"]));
  assert.ok(last.kind === "accepted" && last.receipt.turn !== null);
  assert.equal(scripted.remainingResponses(), 0);
});
