import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { Session } from "../src/index.ts";
import {
  afterEachSave,
  askArgs,
  doneArgs,
  historical,
  id,
  send,
  settled,
  start,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;

function responses() {
  return [
    fauxAssistantMessage(
      fauxToolCall("probe_done", doneArgs, { id: "d" }),
      toolUse
    ),
    fauxAssistantMessage("I have what I need."),
    fauxAssistantMessage("Teacher, only after an explicit Continue."),
  ];
}

/** Aborts once, inside the save whose saved file first matches. */
function abortWhen(
  t: Parameters<typeof afterEachSave>[0],
  session: () => Session | undefined,
  matches: (saved: {
    turn: { kind: string; outcome?: string };
    teacherHandoff?: { kind: string };
  }) => boolean
): { readonly fired: () => boolean; readonly stopped: Promise<void>[] } {
  let fired = false;
  const stopped: Promise<void>[] = [];
  afterEachSave(t, async (path) => {
    const current = session();
    if (fired || !current || !path.includes(current.id)) {
      return;
    }
    if (matches(JSON.parse(await readFile(path, "utf8")))) {
      fired = true;
      // Awaited at the end of the test: the run is still inside this save, so awaiting the abort
      // here would wait on itself. One tick lets the acceptance lane deliver it.
      stopped.push(current.abort());
      await tick();
    }
  });
  return { fired: () => fired, stopped };
}

for (const point of [
  "the concluding settlement",
  "the automatic handoff",
] as const) {
  test(`an abort during ${point} save starts no teacher request and leaves explicit Continue`, async (t) => {
    let session: Session | undefined;
    const { labs, scripted, sessions } = await start(t, responses());
    const { fired, stopped } = abortWhen(
      t,
      () => session,
      (saved) =>
        point === "the concluding settlement"
          ? saved.turn.kind === "settled" &&
            saved.teacherHandoff?.kind === "pending"
          : saved.teacherHandoff?.kind === "consumed"
    );
    session = await historical(sessions, labs, point, "choice");
    await send(session, "m1", {
      kind: "message",
      text: "Teach me cache stampedes.",
    });
    // Let the aborted settlement finish.
    for (
      let attempt = 0;
      attempt < 100 && session.view().record.turn.kind === "unfinished";
      attempt += 1
    ) {
      // biome-ignore lint/performance/noAwaitInLoops: wait for settlement.
      await tick();
    }
    assert.ok(fired());
    await Promise.all(stopped);
    const view = session.view();
    assert.equal(scripted.remainingResponses(), 1, "no teacher request");
    assert.ok(
      view.record.turn.kind === "settled" &&
        view.record.turn.outcome === "aborted"
    );
    assert.deepEqual(
      view.record.teacherHandoff.kind,
      point === "the concluding settlement" ? "pending" : "consumed"
    );
    if (view.record.teacherHandoff.kind === "pending") {
      assert.equal(view.record.teacherHandoff.automatic, false);
    }
    assert.equal(view.recovery.kind, "reply-aborted");
    const feed = await session.watch();
    const first: string[] = [];
    for await (const event of feed.events) {
      first.push(event.type);
      if (event.type === "agent_end") {
        break;
      }
    }
    feed.close();
    assert.ok(
      !first.includes("agent_start"),
      "idle, not a hidden running turn"
    );
    await session.submit({ action: { kind: "continue" }, id: id("continue") });
    await settled(session);
    assert.equal(
      scripted.remainingResponses(),
      0,
      "Continue starts the teacher"
    );
    assert.equal(session.view().recovery.kind, "none");
  });
}

for (const silent of [true, false]) {
  test(`late Abort amends a ${silent ? "silent" : "prose"} stalled settlement before publishing recovery`, async (t) => {
    let session: Session | undefined;
    const { labs, sessions, scripted } = await start(t, [
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), toolUse),
      ...(silent
        ? [
            fauxAssistantMessage(""),
            fauxAssistantMessage(""),
            fauxAssistantMessage(""),
          ]
        : [
            fauxAssistantMessage("Thinking."),
            fauxAssistantMessage("Still thinking."),
          ]),
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), toolUse),
    ]);
    const { fired, stopped } = abortWhen(
      t,
      () => session,
      (saved) =>
        saved.turn.kind === "settled" && saved.turn.outcome === "stalled"
    );
    session = await historical(sessions, labs, "stalled-abort", "choice");
    await send(session, "m1", { kind: "message", text: "Start." });
    const question = session
      .view()
      .record.questions.find((state) => state.kind === "pending");
    assert.ok(question);
    await send(session, "a1", {
      answer: { kind: "submit", values: ["Sketch it"] },
      kind: "answer",
      question: question.entry.id,
    });
    await Promise.all(stopped);
    assert.ok(fired());
    const view = session.view();
    assert.ok(
      view.record.turn.kind === "settled" &&
        view.record.turn.outcome === "aborted"
    );
    assert.equal(scripted.remainingResponses(), 1);
    // A stopped stalled reply still needs explicit Continue, not another automatic request.
    assert.equal(view.recovery.kind, "reply-aborted");
    await send(session, "c1", { kind: "continue" });
    assert.equal(scripted.remainingResponses(), 0);
    assert.equal(
      session
        .view()
        .record.questions.filter((state) => state.kind === "pending").length,
      1
    );
  });
}
