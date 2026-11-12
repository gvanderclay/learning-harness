import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  afterEachSave,
  answer,
  askArgs,
  create,
  failSave,
  id,
  only,
  pending,
  record,
  savedText,
  send,
  settled,
  start,
} from "./support.ts";

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  return { entered, ready, release, wait };
}
test("a steer follows the whole assistant/tool batch, never separating a call from its result", async (t) => {
  const hold = gate();
  t.after(hold.release);
  let delivered: Context | undefined;
  const { sessions } = await start(t, [
    async () => {
      hold.entered();
      await hold.wait;
      return fauxAssistantMessage(
        fauxToolCall("unknown_tool", {}, { id: "tool" }),
        { stopReason: "toolUse" }
      );
    },
    (context: Context) => {
      delivered = context;
      return fauxAssistantMessage("Understood.");
    },
  ]);
  const session = await create(sessions);
  await session.submit({
    action: { kind: "message", text: "Start." },
    id: id("m"),
  });
  await hold.ready;
  await session.submit({
    action: { kind: "message", text: "Focus." },
    id: id("s"),
  });
  hold.release();
  await settled(session);
  assert.ok(delivered);
  const tail = delivered.messages.slice(-3);
  assert.deepEqual(
    tail.map((message) => message.role),
    ["assistant", "toolResult", "user"]
  );
  assert.equal(tail[1]?.role === "toolResult" && tail[1].toolCallId, "tool");
  assert.equal(tail[2]?.content, "Focus.");
});

test("a message arriving during the settlement save parks without creating a second concurrent run", async (t) => {
  const { sessions, scripted } = await start(t, [
    fauxAssistantMessage("Done."),
    fauxAssistantMessage("Reply."),
  ]);
  const session = await create(sessions);
  let queued: ReturnType<typeof session.submit> | undefined;
  let injected = false;
  const restore = afterEachSave(t, async (path) => {
    if (injected) {
      return;
    }
    const file = JSON.parse(await readFile(path, "utf8"));
    if (file.turn.kind === "settled") {
      injected = true;
      queued = session.submit({
        action: { kind: "message", text: "Focus." },
        id: id("s"),
      });
      await tick();
    }
  });
  await send(session, "m", { kind: "message", text: "Start." });
  assert.ok(queued);
  assert.equal((await queued).kind, "accepted");
  restore();
  assert.equal(scripted.remainingResponses(), 1);
  const { turn } = session.view().record;
  assert.ok(turn.kind === "settled");
  assert.equal(turn.id, "turn:m");
  assert.equal(session.view().record.queuedSteers.length, 1);
  assert.equal(session.view().recovery.kind, "continue-required");
  await send(session, "c", { kind: "continue" });
  assert.equal(scripted.remainingResponses(), 0);
});

for (const outcome of ["unchanged", "unknown"] as const) {
  for (const seam of ["queue", "dismiss", "deliver"] as const) {
    test(`a ${outcome} save failure at ${seam} never exposes unsaved steering and reopens from durable truth`, async (t) => {
      const hold = gate();
      t.after(hold.release);
      const { sessions, scripted } = await start(t, [
        async () => {
          hold.entered();
          await hold.wait;
          return fauxAssistantMessage("Working.");
        },
        fauxAssistantMessage("Must not run after a failed delivery save."),
      ]);
      const session = await create(sessions);
      await session.submit({
        action: { kind: "message", text: "Start." },
        id: id("m"),
      });
      await hold.ready;
      const command = {
        action: { kind: "message", text: "Focus." },
        id: id("s"),
      } as const;
      if (seam !== "queue") {
        await session.submit(command);
      }
      const feed = await session.watch();
      const events = record(feed);
      failSave(t, seam === "deliver" ? 2 : 1, outcome);
      if (seam === "deliver") {
        hold.release();
      } else {
        await assert.rejects(
          session.submit(
            seam === "queue"
              ? command
              : {
                  action: { kind: "dismiss-steer", steer: "input:s" },
                  id: id("d"),
                }
          )
        );
        hold.release();
      }
      const seen = await events;
      assert.equal(seen.at(-1)?.type, "error");
      assert.ok(
        !seen.some(
          (event) => event.type === "message_end" && event.item.id === "input:s"
        )
      );
      assert.equal(
        scripted.remainingResponses(),
        1,
        "no request sees a failed delivery"
      );
      const reopened = await sessions.open(session.id);
      const view = reopened.view().record;
      const delivered = view.entries.some((entry) => entry.id === "input:s");
      const waiting = view.queuedSteers.some((steer) => steer.id === "input:s");
      if (seam === "queue") {
        assert.equal(waiting, outcome === "unknown");
        assert.equal(
          (await reopened.commandStatus(command)) !== null,
          outcome === "unknown"
        );
      } else if (seam === "dismiss") {
        assert.equal(waiting, outcome === "unchanged");
      } else {
        assert.equal(delivered, outcome === "unknown");
        assert.equal(waiting, outcome === "unchanged");
      }
    });
  }
}

test("queued input waits behind every sibling card; a parked message stays dismissible", async (t) => {
  const hold = gate();
  t.after(hold.release);
  let delivered: Context | undefined;
  const { sessions, scripted } = await start(t, [
    async () => {
      hold.entered();
      await hold.wait;
      return fauxAssistantMessage(
        [
          fauxToolCall("ask_user_question", askArgs, { id: "q1" }),
          fauxToolCall("ask_user_question", askArgs, { id: "q2" }),
        ],
        { stopReason: "toolUse" }
      );
    },
    (context: Context) => {
      delivered = context;
      return fauxAssistantMessage("Understood.");
    },
  ]);
  const session = await create(sessions);
  await session.submit({
    action: { kind: "message", text: "Start." },
    id: id("m"),
  });
  await hold.ready;
  await session.submit({
    action: { kind: "message", text: "Focus." },
    id: id("s"),
  });
  await session.submit({
    action: { kind: "message", text: "Discard." },
    id: id("discard"),
  });
  hold.release();
  await settled(session);
  const [first, second] = pending(session.view().record);
  assert.ok(first && second);
  const dismissed = await session.submit({
    action: { kind: "dismiss-steer", steer: "input:discard" },
    id: id("d"),
  });
  assert.equal(dismissed.kind, "accepted");
  await send(session, "a1", answer(first, ["Sketch it"]));
  assert.equal(scripted.remainingResponses(), 1);
  assert.equal(session.view().record.queuedSteers.length, 1);
  await send(session, "a2", answer(second, ["Sketch it"]));
  assert.ok(delivered);
  assert.deepEqual(userTexts(delivered), ["Start.", "Focus."]);
  assert.equal(
    delivered.messages.filter(
      (message) =>
        message.role === "toolResult" &&
        ["q1", "q2"].includes(message.toolCallId)
    ).length,
    2
  );
});

test("provider failure parks steering and a later explicit message delivers the older words first", async (t) => {
  const hold = gate();
  t.after(hold.release);
  let delivered: Context | undefined;
  const { sessions } = await start(t, [
    async () => {
      hold.entered();
      await hold.wait;
      return fauxAssistantMessage("Failed", { stopReason: "error" });
    },
    (context: Context) => {
      delivered = context;
      return fauxAssistantMessage("Understood.");
    },
  ]);
  const session = await create(sessions);
  await session.submit({
    action: { kind: "message", text: "Start." },
    id: id("m"),
  });
  await hold.ready;
  await session.submit({
    action: { kind: "message", text: "First." },
    id: id("s"),
  });
  hold.release();
  await settled(session);
  assert.equal(session.view().recovery.kind, "reply-failed");
  assert.equal(session.view().record.queuedSteers.length, 1);
  await send(session, "next", { kind: "message", text: "Second." });
  assert.ok(delivered);
  assert.deepEqual(userTexts(delivered), ["Start.", "First.", "Second."]);
  assert.equal(session.view().record.queuedSteers.length, 0);
});

test("a saved card still in the live run parks a new steer before the card becomes visible", async (t) => {
  let delivered: Context | undefined;
  const { sessions } = await start(t, [
    card(),
    (context: Context) => {
      delivered = context;
      return fauxAssistantMessage("Understood.");
    },
  ]);
  const session = await create(sessions);
  let queued: ReturnType<typeof session.submit> | undefined;
  const restore = afterEachSave(t, async (path) => {
    const file = JSON.parse(await readFile(path, "utf8"));
    if (
      !queued &&
      file.entries.some(
        (entry: { questions?: unknown[] }) => entry.questions?.length
      )
    ) {
      queued = session.submit({
        action: { kind: "message", text: "Focus." },
        id: id("s"),
      });
      await tick();
    }
  });
  await send(session, "m", { kind: "message", text: "Start." });
  restore();
  assert.ok(queued);
  assert.equal((await queued).kind, "accepted");
  assert.equal(session.view().record.queuedSteers.length, 1);
  assert.equal(
    pending(session.view().record).length,
    1,
    "steering never answers or skips the card"
  );
  await send(
    session,
    "a",
    answer(only(pending(session.view().record)), ["Sketch it"])
  );
  assert.ok(delivered);
  assert.deepEqual(userTexts(delivered), ["Start.", "Focus."]);
});

function userTexts(context: Context): string[] {
  return context.messages.flatMap((message) =>
    message.role === "user"
      ? [
          typeof message.content === "string"
            ? message.content
            : message.content
                .flatMap((block) => (block.type === "text" ? [block.text] : []))
                .join(""),
        ]
      : []
  );
}
function card() {
  return fauxAssistantMessage(
    fauxToolCall("ask_user_question", askArgs, { id: "q1" }),
    { stopReason: "toolUse" }
  );
}

test("busy messages are durably queued, dismissible and delivered FIFO at the next step; prose to a steer is not a probe stall", async (t) => {
  const hold = gate();
  t.after(hold.release);
  let delivered: Context | undefined;
  const { labs, sessions, scripted } = await start(t, [
    async () => {
      hold.entered();
      await hold.wait;
      return fauxAssistantMessage("Working.");
    },
    (context: Context) => {
      delivered = context;
      return fauxAssistantMessage("Yes, let's focus on that.");
    },
  ]);
  const session = await create(sessions);
  await session.submit({
    action: { kind: "message", text: "Start." },
    id: id("start"),
  });
  await hold.ready;
  const first = {
    action: { kind: "message", text: "Focus on expiry." },
    id: id("steer1"),
  } as const;
  const discarded = {
    action: { kind: "message", text: "Actually no." },
    id: id("steer2"),
  } as const;
  const second = {
    action: { kind: "message", text: "Explain the tradeoff." },
    id: id("steer3"),
  } as const;
  const accepted = await Promise.all(
    [first, discarded, second].map((command) => session.submit(command))
  );
  assert.ok(accepted.every((outcome) => outcome.kind === "accepted"));
  const saved = JSON.parse(await savedText(labs, session.id));
  assert.deepEqual(
    saved.queuedSteers.map((item: { text: string }) => item.text),
    ["Focus on expiry.", "Actually no.", "Explain the tradeoff."]
  );
  assert.ok(
    !saved.entries.some((entry: { id: string }) => entry.id === "input:steer1")
  );
  const dismiss = {
    action: { kind: "dismiss-steer", steer: "input:steer2" },
    id: id("dismiss"),
  } as const;
  assert.equal((await session.submit(dismiss)).kind, "accepted");
  const replay = await session.submit(dismiss);
  assert.ok(replay.kind === "accepted" && replay.replay);
  assert.equal((await session.submit(first)).kind, "accepted");
  hold.release();
  await settled(session);
  assert.ok(delivered);
  assert.deepEqual(userTexts(delivered), [
    "Start.",
    "Focus on expiry.",
    "Explain the tradeoff.",
  ]);
  assert.equal(scripted.remainingResponses(), 0);
  assert.deepEqual(session.view().record.queuedSteers, []);
  assert.ok(
    !session
      .view()
      .record.entries.some(
        (entry) => entry.kind === "user" && entry.origin === "nudge"
      )
  );
  assert.deepEqual(
    await session.submit({
      action: { kind: "dismiss-steer", steer: "input:steer1" },
      id: id("late-dismiss"),
    }),
    { kind: "refused", reason: "steer-not-queued" }
  );
  assert.deepEqual(
    await session.submit({
      ...first,
      action: { kind: "message", text: "Changed" },
    }),
    { kind: "refused", reason: "id-reused" }
  );
});

test("a pending card parks already queued steering until its answer run; no message can bypass the card", async (t) => {
  const hold = gate();
  t.after(hold.release);
  let delivered: Context | undefined;
  const { sessions } = await start(t, [
    async () => {
      hold.entered();
      await hold.wait;
      return card();
    },
    (context: Context) => {
      delivered = context;
      return fauxAssistantMessage("Understood.");
    },
  ]);
  const session = await create(sessions);
  await session.submit({
    action: { kind: "message", text: "Start." },
    id: id("start"),
  });
  await hold.ready;
  assert.equal(
    (
      await session.submit({
        action: { kind: "message", text: "Focus on expiry." },
        id: id("steer"),
      })
    ).kind,
    "accepted"
  );
  hold.release();
  await settled(session);
  assert.equal(session.view().record.queuedSteers.length, 1);
  assert.deepEqual(
    await session.submit({
      action: { kind: "message", text: "Ignore the card." },
      id: id("bypass"),
    }),
    { kind: "refused", reason: "pending-question" }
  );
  await send(
    session,
    "answer",
    answer(only(pending(session.view().record)), ["Sketch it"])
  );
  assert.ok(delivered);
  assert.deepEqual(userTexts(delivered), ["Start.", "Focus on expiry."]);
  assert.deepEqual(session.view().record.queuedSteers, []);
});

test("aborted queued steering survives restart; open/watch never runs it and Continue delivers once", async (t) => {
  const hold = gate();
  t.after(hold.release);
  const { labs, sessions } = await start(t, [
    async () => {
      hold.entered();
      await hold.wait;
      return fauxAssistantMessage("", { stopReason: "aborted" });
    },
  ]);
  const session = await create(sessions);
  await session.submit({
    action: { kind: "message", text: "Start." },
    id: id("start"),
  });
  await hold.ready;
  const command = {
    action: { kind: "message", text: "Focus on expiry." },
    id: id("steer"),
  } as const;
  assert.equal((await session.submit(command)).kind, "accepted");
  const stopped = session.abort();
  hold.release();
  await stopped;
  await sessions.close();
  let delivered: Context | undefined;
  const resumed = await start(
    t,
    [
      (context: Context) => {
        delivered = context;
        return fauxAssistantMessage("Understood.");
      },
    ],
    labs
  );
  const opened = await resumed.sessions.open(session.id);
  await settled(opened);
  assert.equal(resumed.scripted.remainingResponses(), 1);
  assert.equal(opened.view().record.queuedSteers.length, 1);
  assert.equal((await opened.submit(command)).kind, "accepted");
  assert.equal(resumed.scripted.remainingResponses(), 1);
  await send(opened, "continue", { kind: "continue" });
  assert.ok(delivered);
  assert.deepEqual(
    userTexts(delivered).filter((text) => text === "Focus on expiry."),
    ["Focus on expiry."]
  );
  assert.equal(opened.view().record.queuedSteers.length, 0);
});
