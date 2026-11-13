import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  NUDGE_TEXT,
  openStore,
  type RecordView,
} from "@learning-harness/record";
import { history } from "../src/history.ts";
import { catalogOf } from "../src/probe-evidence.ts";
import {
  answer,
  askArgs,
  create,
  createHistorical,
  doneArgs,
  id,
  labsDirectory,
  only,
  pending,
  probeArgs,
  send,
  start,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const opening = { kind: "message", text: "Start this lab." } as const;
const commitBrief = /commit the diagnostic brief with probe_prepare/u;
const concludeProbe = /probe_done/u;

function card(name: "probe" | "ask_user_question", callId: string) {
  return fauxAssistantMessage(
    fauxToolCall(name, name === "probe" ? probeArgs : askArgs, { id: callId }),
    toolUse
  );
}

function textOf(content: Context["messages"][number]["content"]): string {
  return typeof content === "string"
    ? content
    : content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("\n");
}

function silentReplies(context: Context): number {
  return context.messages.filter(
    (message) =>
      message.role === "assistant" &&
      message.content.every(
        (block) =>
          block.type === "thinking" ||
          (block.type === "text" && block.text.trim() === "")
      )
  ).length;
}

function carriesNudge(context: Context): boolean {
  return context.messages.some(
    (message) =>
      message.role === "user" &&
      Object.values(NUDGE_TEXT).includes(
        textOf(message.content) as (typeof NUDGE_TEXT)[keyof typeof NUDGE_TEXT]
      )
  );
}

function nudges(view: RecordView) {
  return view.entries.filter(
    (entry) => entry.kind === "user" && entry.origin === "nudge"
  );
}

test("an unprepared source-grounded stall points to committing the brief, and its answered nudge leaves the wire", async (t) => {
  let nudged: Context | undefined;
  let later: Context | undefined;
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage(""),
    (context: Context) => {
      nudged = context;
      return card("ask_user_question", "q1");
    },
    (context: Context) => {
      later = context;
      return card("ask_user_question", "q2");
    },
  ]);
  const session = await sessions.createLearning({
    createId: "unprepared-stall",
    mechanics: "choice",
  });
  await send(session, "m1", opening);
  const view = session.view().record;
  const [nudge] = nudges(view);
  assert.ok(nudge?.kind === "user");
  assert.ok(nudged);
  const text = textOf(nudged.messages.at(-1)?.content ?? "");
  assert.equal(nudge.message.content, text);
  assert.match(text, commitBrief);
  assert.doesNotMatch(text, concludeProbe);
  assert.ok(!history(view).some((item) => item.id === nudge.id));
  assert.ok(!catalogOf(view).some((item) => item.entryId === nudge.id));
  await send(session, "a1", answer(only(pending(view)), ["Sketch it"]));
  assert.ok(later);
  assert.ok(!carriesNudge(later));
  assert.equal(scripted.remainingResponses(), 0);
});

test("an empty prober reply after an answer gets one hidden nudge, and the same run asks the next question", async (t) => {
  let nudged: Context | undefined;
  let later: Context | undefined;
  const { scripted, sessions } = await start(t, [
    card("probe", "q1"),
    fauxAssistantMessage(""),
    (context: Context) => {
      nudged = context;
      return card("ask_user_question", "q2");
    },
    (context: Context) => {
      later = context;
      return card("probe", "q3");
    },
  ]);
  const session = await create(sessions);
  await send(session, "m1", opening);
  await send(
    session,
    "a1",
    answer(only(pending(session.view().record)), ["many"])
  );
  const view = session.view().record;
  assert.deepEqual(view.turn, {
    id: "turn:a1",
    kind: "settled",
    outcome: "complete",
  });
  assert.equal(pending(view).length, 1, "the nudged run posed the next card");
  const [nudge] = nudges(view);
  assert.ok(nudge?.kind === "user");
  assert.equal(nudges(view).length, 1);
  assert.equal(nudge.message.content, NUDGE_TEXT["probe-stalled"]);
  const at = view.entries.indexOf(nudge);
  const before = view.entries[at - 1];
  assert.ok(before?.kind === "assistant" && before.turn === "turn:a1");
  assert.equal(textOf(before.message.content), "", "the empty reply is kept");

  assert.ok(nudged);
  const last = nudged.messages.at(-1);
  assert.equal(last?.role, "user");
  assert.equal(textOf(last?.content ?? ""), NUDGE_TEXT["probe-stalled"]);
  assert.equal(silentReplies(nudged), 0, "the empty reply never goes back");

  const items = history(view);
  assert.ok(!items.some((item) => item.id === nudge.id));
  assert.ok(!items.some((item) => item.id === before.id));
  assert.ok(!catalogOf(view).some((item) => item.entryId === nudge.id));

  await send(session, "a2", answer(only(pending(view)), ["Sketch it"]));
  assert.ok(later);
  assert.equal(silentReplies(later), 0);
  assert.ok(!carriesNudge(later), "an answered nudge leaves the wire");
  assert.equal(scripted.remainingResponses(), 0);
});

test("a prose reply that stops the probe after an answer stays visible, and one nudge brings the next question", async (t) => {
  const prose = "You hold the basics. Next is where expiry matters.";
  let nudged: Context | undefined;
  let later: Context | undefined;
  const { scripted, sessions } = await start(t, [
    card("probe", "q1"),
    fauxAssistantMessage(prose),
    (context: Context) => {
      nudged = context;
      return card("ask_user_question", "q2");
    },
    (context: Context) => {
      later = context;
      return card("probe", "q3");
    },
  ]);
  const session = await create(sessions);
  await send(session, "m1", opening);
  await send(
    session,
    "a1",
    answer(only(pending(session.view().record)), ["many"])
  );
  const view = session.view().record;
  assert.equal(nudges(view).length, 1);
  assert.equal(pending(view).length, 1);
  assert.ok(
    history(view).some(
      (item) =>
        item.kind === "text" && item.author === "tutor" && item.text === prose
    ),
    "the learner keeps the prose"
  );
  assert.ok(nudged);
  const [reply, nudge] = nudged.messages.slice(-2);
  assert.equal(reply?.role, "assistant");
  assert.equal(textOf(reply?.content ?? ""), prose);
  assert.equal(textOf(nudge?.content ?? ""), NUDGE_TEXT["probe-stalled"]);

  await send(session, "a2", answer(only(pending(view)), ["Sketch it"]));
  assert.ok(later);
  assert.ok(!carriesNudge(later));
  assert.ok(
    later.messages.some(
      (message) =>
        message.role === "assistant" && textOf(message.content) === prose
    ),
    "the prose stays in the model's history"
  );
  assert.equal(scripted.remainingResponses(), 0);
});

test("a model that keeps replying empty gets two nudges, then the run ends as before", async (t) => {
  const { scripted, sessions } = await start(t, [
    card("probe", "q1"),
    fauxAssistantMessage(""),
    fauxAssistantMessage(""),
    fauxAssistantMessage(""),
    fauxAssistantMessage("unused"),
  ]);
  const session = await create(sessions);
  await send(session, "m1", opening);
  await send(
    session,
    "a1",
    answer(only(pending(session.view().record)), ["many"])
  );
  const view = session.view();
  assert.equal(nudges(view.record).length, 2);
  assert.deepEqual(view.record.turn, {
    id: "turn:a1",
    kind: "settled",
    outcome: "complete",
  });
  assert.deepEqual(view.recovery, { kind: "none" });
  assert.equal(scripted.remainingResponses(), 1);
});

test("a reply with text is redirected once per run", async (t) => {
  const { scripted, sessions } = await start(t, [
    card("probe", "q1"),
    fauxAssistantMessage("Next is where it gets hard."),
    fauxAssistantMessage("Still thinking about it."),
    fauxAssistantMessage("unused"),
  ]);
  const session = await create(sessions);
  await send(session, "m1", opening);
  await send(
    session,
    "a1",
    answer(only(pending(session.view().record)), ["many"])
  );
  const view = session.view();
  assert.equal(nudges(view.record).length, 1);
  assert.equal(view.record.turn.kind, "settled");
  assert.deepEqual(view.recovery, { kind: "none" });
  assert.equal(scripted.remainingResponses(), 1);
});

test("a prose reply to the learner's own message stands without a nudge", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage("Hello. What would you like to work on?"),
    fauxAssistantMessage("unused"),
  ]);
  const session = await create(sessions);
  await send(session, "m1", opening);
  assert.equal(nudges(session.view().record).length, 0);
  assert.equal(scripted.remainingResponses(), 1);
});

test("after the conclusion the closing sentence and the teacher's prose stand; an empty teacher reply is nudged", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage(
      fauxToolCall("probe_done", doneArgs, { id: "d1" }),
      toolUse
    ),
    fauxAssistantMessage(""),
    fauxAssistantMessage(""),
    fauxAssistantMessage("Here is the course in a few sentences."),
  ]);
  const session = await create(sessions);
  await send(session, "m1", opening);
  const view = session.view().record;
  assert.equal(view.phaseEvents.length, 1);
  const [nudge] = nudges(view);
  assert.ok(nudge?.kind === "user");
  assert.equal(
    nudges(view).length,
    1,
    "the empty closing sentence is not nudged"
  );
  assert.equal(nudge.message.content, NUDGE_TEXT["empty-reply"]);
  assert.equal(view.teacherHandoff.kind, "consumed");
  assert.ok(view.turn.kind === "settled" && view.turn.outcome === "complete");
  assert.equal(scripted.remainingResponses(), 0);
});

test("empty replies saved by earlier runs never reach a later request", async (t) => {
  const labs = await labsDirectory(t);
  const store = await openStore(labs);
  const record = await createHistorical(store, labs, {
    createId: "saved-empties",
    mechanics: "choice",
  });
  const accepted = await record.commit({
    command: id("m1"),
    input: opening,
    kind: "input",
    now: 1,
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  await record.commit({
    kind: "message-end",
    message: fauxAssistantMessage(""),
    messageId: "empty",
    turn: accepted.startTurn,
  });
  await record.commit({
    kind: "settle",
    now: 2,
    outcome: "complete",
    turn: accepted.startTurn,
  });
  await store.close();

  let seen: Context | undefined;
  const { sessions } = await start(
    t,
    [
      (context: Context) => {
        seen = context;
        return card("probe", "q1");
      },
    ],
    labs
  );
  const session = await sessions.open(record.view().id);
  await send(session, "m2", { kind: "message", text: "Are you there?" });
  assert.ok(seen);
  assert.equal(silentReplies(seen), 0);
  assert.equal(
    session.view().record.entries.filter((entry) => entry.id === "empty")
      .length,
    1,
    "the record keeps what the provider returned"
  );
});
