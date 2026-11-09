import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import type {
  AssistantMessage,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import { validateToolArguments } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { StreamEvent } from "@learning-harness/contract";
import {
  loadProbePrompt,
  phase,
  projectHistory,
} from "@learning-harness/phases";
import { questionFromCall, questionTools } from "@learning-harness/questions";
import type { RecordView } from "@learning-harness/record";
import { history } from "../src/history.ts";
import type { Session } from "../src/index.ts";
import {
  afterEachSave,
  assessment,
  create,
  doneArgs,
  failSave,
  id,
  invalidProbeArgs,
  labsDirectory,
  only,
  pending,
  probeArgs,
  promptsDirectory,
  record,
  send,
  sessionFile,
  settled,
  start,
  unansweredCalls,
} from "./support.ts";

const savedReadOnly = /saved and available for read-only review/u;
const immediateTeaching =
  /call plan_init|teaching phase takes over|teacher plans from it/u;

test("conclusion saves a read-only assessment and stops without sending the stored future handoff to a teacher", async (t) => {
  let requests = 0;
  const { labs, scripted, sessions } = await start(t, [
    () => {
      requests += 1;
      return fauxAssistantMessage(
        fauxToolCall("probe_done", doneArgs, { id: "d" }),
        { stopReason: "toolUse" }
      );
    },
    (context) => {
      requests += 1;
      const result = context.messages.at(-1);
      assert.ok(
        result?.role === "toolResult" && result.toolName === "probe_done"
      );
      assert.match(JSON.stringify(result.content), savedReadOnly);
      assert.doesNotMatch(JSON.stringify(context.messages), immediateTeaching);
      return fauxAssistantMessage("Your starting-point assessment is saved.");
    },
    fauxAssistantMessage("A teacher turn must not run."),
  ]);
  const session = await create(sessions);
  await send(session, "start", { kind: "message", text: "Start this lab." });
  assert.equal(requests, 2, "probe call and closing continuation only");
  assert.equal(scripted.remainingResponses(), 1);
  const saved = session.view().record;
  assert.deepEqual(saved.phaseEvents[0]?.assessment, assessment);
  assert.equal(
    saved.entries.at(-1)?.kind,
    "probe-handoff",
    "record seam is retained, not executed"
  );
  await Promise.all(
    (
      [{ kind: "continue" }, { kind: "message", text: "Teach now." }] as const
    ).map(async (action) => {
      assert.deepEqual(
        await session.submit({ action, id: id(`late-${action.kind}`) }),
        { kind: "refused", reason: "teacher-boundary" }
      );
    })
  );
  await sessions.close();
  const reopened = await start(
    t,
    [fauxAssistantMessage("No automatic resume.")],
    labs
  );
  const restored = await reopened.sessions.open(session.id);
  assert.deepEqual(restored.view().record, saved);
  assert.equal(reopened.scripted.remainingResponses(), 1);
});

const start1 = { kind: "message", text: "Start this lab." } as const;
const refusedWhileOpen = {
  error:
    "A question is still open — resolve it (or let him answer) before concluding the probe. " +
    "probe_done only fires with no question outstanding.",
  ok: false,
};
const closedQuestions =
  "The probe is already concluded, so no more questions can be posed. Say your closing sentence and end your turn.";
const toolUse = { stopReason: "toolUse" } as const;

function textOf(entry: { readonly message: ToolResultMessage }): string {
  return entry.message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
}

function results(view: RecordView) {
  return view.entries.flatMap((entry) =>
    entry.kind === "tool" ? [entry] : []
  );
}

for (const order of ["question-first", "conclusion-first"] as const) {
  test(`the production gate refuses probe_done beside a valid question in its batch, ${order}`, async (t) => {
    const question = fauxToolCall("probe", probeArgs, { id: "q" });
    const done = fauxToolCall("probe_done", doneArgs, { id: "d" });
    const { scripted, sessions } = await start(t, [
      fauxAssistantMessage(
        order === "question-first" ? [question, done] : [done, question],
        toolUse
      ),
    ]);
    const session = await create(sessions);
    await send(session, "m1", start1);
    const view = session.view().record;
    assert.equal(scripted.remainingResponses(), 0);
    assert.deepEqual(phase(view), { kind: "probe" });
    assert.equal(pending(view).length, 1);
    const refusal = only(results(view));
    assert.equal(refusal.message.isError, false);
    assert.deepEqual(refusal.message.details, refusedWhileOpen);
  });
}

test("two probe_done calls in one batch save one conclusion and refuse the second", async (t) => {
  const { sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe_done", doneArgs, { id: "d1" }),
        fauxToolCall("probe_done", doneArgs, { id: "d2" }),
      ],
      toolUse
    ),
    fauxAssistantMessage("Your edge is bracketed."),
  ]);
  const session = await create(sessions);
  await send(session, "m1", start1);
  const view = session.view().record;
  assert.equal(view.phaseEvents.length, 1);
  const [success, refused] = results(view);
  assert.equal(view.phaseEvents[0]?.source.ordinal, 0);
  assert.equal(success?.message.isError, false);
  assert.deepEqual(refused?.message.details, {
    error: "The probe is already concluded — probe_done fires exactly once.",
    ok: false,
  });
  assert.ok(session.teacherHandoff());
});

test("[probe_done, invalid question] concludes, refuses the question without a card, and recovers to teacher-ready after any crash", async (t) => {
  const snapshots: string[] = [];
  const { sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe_done", doneArgs, { id: "d" }),
        fauxToolCall("probe", invalidProbeArgs, { id: "q" }),
      ],
      toolUse
    ),
    (context) => {
      const last = context.messages.at(-1);
      assert.ok(last?.role === "toolResult" && last.isError);
      return fauxAssistantMessage("Your edge is bracketed.");
    },
  ]);
  const session = await create(sessions);
  const stop = afterEachSave(t, async (path) => {
    snapshots.push(await readFile(path, "utf8"));
  });
  await send(session, "m1", start1);
  stop();
  const view = session.view().record;
  assert.equal(view.phaseEvents.length, 1);
  assert.deepEqual(view.questions, []);
  const [, refusedQuestion] = results(view);
  assert.equal(refusedQuestion?.message.toolName, "probe");
  assert.equal(refusedQuestion?.message.isError, true);
  assert.ok(session.teacherHandoff());
  assert.ok(!history(view).some((item) => item.kind === "question"));

  await Promise.all(
    snapshots.map(async (text, index) => {
      const labs = await labsDirectory(t);
      await mkdir(dirname(sessionFile(labs, view.id)), { recursive: true });
      await writeFile(sessionFile(labs, view.id), text);
      const { sessions: later } = await start(t, [], labs);
      const restored = await later.open(view.id);
      const saved = restored.view().record;
      assert.deepEqual(pending(saved), [], `save ${index + 1} leaves no card`);
      assert.equal(
        restored.teacherHandoff() !== null,
        saved.phaseEvents.length > 0,
        `save ${index + 1} keeps teacher-ready recovery`
      );
    })
  );
  assert.equal(snapshots.length, 6);
});

for (const scenario of [
  "after a bare conclusion",
  "after a conclusion beside an invalid question",
] as const) {
  test(`a question the closing continuation asks ${scenario} is refused, saved as an error, and ends the run`, async (t) => {
    const first =
      scenario === "after a bare conclusion"
        ? [fauxToolCall("probe_done", doneArgs, { id: "d" })]
        : [
            fauxToolCall("probe_done", doneArgs, { id: "d" }),
            fauxToolCall("probe", invalidProbeArgs, { id: "q0" }),
          ];
    const { scripted, sessions } = await start(t, [
      fauxAssistantMessage(first, toolUse),
      fauxAssistantMessage(
        fauxToolCall("probe", probeArgs, { id: "q" }),
        toolUse
      ),
      fauxAssistantMessage("never requested"),
    ]);
    const session = await create(sessions);
    await send(session, "m1", start1);
    assert.equal(scripted.remainingResponses(), 1);
    const view = session.view().record;
    assert.equal(phase(view).kind, "plan");
    assert.deepEqual(view.questions, []);
    const refusal = results(view).at(-1);
    assert.equal(refusal?.message.isError, true);
    assert.deepEqual(refusal?.message.content, [
      { text: closedQuestions, type: "text" },
    ]);
    assert.equal(view.entries.at(-1)?.kind, "probe-handoff");
    assert.ok(session.teacherHandoff());
    assert.deepEqual(session.view().recovery, { kind: "none" });
  });
}

function concludeThenAsk() {
  return [
    fauxAssistantMessage(
      fauxToolCall("probe_done", doneArgs, { id: "d" }),
      toolUse
    ),
    fauxAssistantMessage(
      fauxToolCall("probe", probeArgs, { id: "q" }),
      toolUse
    ),
    fauxAssistantMessage("never requested"),
  ];
}

function endsAtCall(text: string, callId: string): boolean {
  const last = JSON.parse(text).entries.at(-1);
  return (
    last?.kind === "assistant" &&
    last.message.content.some(
      (block: { type: string; id?: string }) =>
        block.type === "toolCall" && block.id === callId
    )
  );
}

function withOlderCard(text: string): string {
  const file = JSON.parse(text);
  const asked = file.entries.at(-1);
  const built = questionFromCall(
    asked.message.content[0],
    { assistantId: asked.id, ordinal: 0 },
    asked.message.timestamp
  );
  assert.ok(built.kind === "valid");
  asked.questions = [built.entry];
  return JSON.stringify(file);
}

async function assertTeacherReady(session: Session): Promise<void> {
  const view = session.view();
  assert.equal(phase(view.record).kind, "plan");
  assert.deepEqual(pending(view.record), [], "no card survives the conclusion");
  assert.deepEqual(view.recovery, { kind: "none" });
  const connected = (await settled(session)).map((event) => event.type);
  assert.ok(!connected.includes("question"));
  assert.ok(connected.includes("teacher_ready"));
  assert.ok(
    !history(view.record).some((item) => item.kind === "question"),
    "no card in the history either"
  );
  const handoff = session.teacherHandoff();
  assert.ok(handoff);
  assert.deepEqual(
    unansweredCalls(handoff.messages),
    [],
    "every call in the teacher's input has a result"
  );
  for (const action of [{ kind: "continue" }, start1] as const) {
    assert.deepEqual(
      // biome-ignore lint/performance/noAwaitInLoops: both commands go to one session, one at a time.
      await session.submit({ action, id: id(`late-${action.kind}`) }),
      { kind: "refused", reason: "teacher-boundary" }
    );
  }
}

async function reopenTwice(
  t: test.TestContext,
  labs: string,
  sessionId: Session["id"]
): Promise<Session> {
  const first = await start(t, [fauxAssistantMessage("never requested")], labs);
  const restored = await first.sessions.open(sessionId);
  await assertTeacherReady(restored);
  assert.equal(first.scripted.remainingResponses(), 1, "opening runs nothing");
  await first.sessions.close();
  const repaired = await readFile(sessionFile(labs, sessionId), "utf8");
  const second = await start(t, [], labs);
  const again = await second.sessions.open(sessionId);
  assert.equal(
    await readFile(sessionFile(labs, sessionId), "utf8"),
    repaired,
    "a second open repairs nothing"
  );
  assert.deepEqual(again.view().record.entries, restored.view().record.entries);
  return again;
}

for (const saved of ["as saved now", "as older code saved it, with a card"]) {
  test(`a crash after the closing continuation's question is saved, before its refusal, reopens teacher-ready with no card and every call answered (${saved})`, async (t) => {
    const snapshots: string[] = [];
    const { sessions } = await start(t, concludeThenAsk());
    const session = await create(sessions);
    const stop = afterEachSave(t, async (path) => {
      snapshots.push(await readFile(path, "utf8"));
    });
    await send(session, "m1", start1);
    stop();
    const crashed = snapshots.find((text) => endsAtCall(text, "q"));
    assert.ok(crashed, "a save holds the question before its refusal");
    const labs = await labsDirectory(t);
    const file = sessionFile(labs, session.id);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(
      file,
      saved === "as saved now" ? crashed : withOlderCard(crashed)
    );
    await reopenTwice(t, labs, session.id);
  });
}

for (const outcome of ["unchanged", "unknown"] as const) {
  test(`a failed save (${outcome}) of the refusal of a question asked after the conclusion reopens teacher-ready with no card`, async (t) => {
    const { labs, sessions } = await start(t, concludeThenAsk());
    const session = await create(sessions);
    const feed = await session.watch();
    const events = record(feed);
    failSave(t, 5, outcome);
    await session.submit({ action: start1, id: id("m1") });
    assert.equal((await events).at(-1)?.type, "error");
    const onDisk = await readFile(sessionFile(labs, session.id), "utf8");
    assert.equal(
      endsAtCall(onDisk, "q"),
      outcome === "unchanged",
      "the refusal is the save that failed"
    );
    await sessions.close();
    await reopenTwice(t, labs, session.id);
  });
}

const nullDetails = fauxToolCall(
  "probe",
  { ...probeArgs, details: null },
  { id: "q" }
);
const invalidInput = /^Invalid tool input for tool "probe":\n- /u;

test("the record rejects a question call that Pi's own argument check accepts", () => {
  const tool = only(questionTools("choice").filter((t) => t.name === "probe"));
  const prepared = tool.prepareArguments?.(nullDetails.arguments);
  assert.ok(typeof prepared === "object" && prepared !== null);
  assert.doesNotThrow(() =>
    validateToolArguments(tool, { ...nullDetails, arguments: { ...prepared } })
  );
  assert.equal(
    questionFromCall(nullDetails, { assistantId: "a", ordinal: 0 }, 0).kind,
    "invalid"
  );
});

async function runFirstTurn(session: Session): Promise<StreamEvent[]> {
  const feed = await session.watch();
  await session.submit({ action: start1, id: id("m1") });
  const seen: StreamEvent[] = [];
  let ends = 0;
  for await (const event of feed.events) {
    seen.push(event);
    if (event.type === "agent_end") {
      ends += 1;
      if (ends === 2) {
        break;
      }
    }
  }
  return seen;
}

function resultFor(view: RecordView, callId: string) {
  return only(results(view).filter((r) => r.message.toolCallId === callId));
}

test("a question the record saved no card for gets an input error instead of a placeholder, and the prober retries", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage([fauxText("Quick check."), nullDetails], toolUse),
    (context) => {
      const last = context.messages.at(-1);
      assert.ok(last?.role === "toolResult" && last.toolCallId === "q");
      assert.equal(last.isError, true);
      return fauxAssistantMessage(
        fauxToolCall("probe", probeArgs, { id: "q2" }),
        toolUse
      );
    },
  ]);
  const session = await create(sessions);
  const events = await runFirstTurn(session);
  const view = session.view().record;
  assert.equal(scripted.remainingResponses(), 0, "the model retried");
  const refused = resultFor(view, "q");
  assert.equal(refused.message.isError, true);
  assert.match(textOf(refused), invalidInput);
  const card = only(view.questions);
  assert.equal(card.kind, "pending");
  assert.equal(card.entry.source.assistantId, view.entries.at(-1)?.id);
  assert.deepEqual(
    events.flatMap((event) =>
      event.type === "question" ? [event.question.id] : []
    ),
    [card.entry.id],
    "the learner sees only the retried card"
  );
});

test("[record-invalid question, probe_done] concludes after an input error for the question and hands the teacher every call answered", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage(
      [nullDetails, fauxToolCall("probe_done", doneArgs, { id: "d" })],
      toolUse
    ),
    fauxAssistantMessage("Your edge is bracketed."),
  ]);
  const session = await create(sessions);
  const events = await runFirstTurn(session);
  const view = session.view().record;
  assert.equal(scripted.remainingResponses(), 0);
  assert.match(textOf(resultFor(view, "q")), invalidInput);
  assert.equal(phase(view).kind, "plan");
  assert.deepEqual(view.questions, []);
  assert.ok(!events.some((event) => event.type === "question"));
  const handoff = session.teacherHandoff();
  assert.ok(handoff);
  assert.deepEqual(unansweredCalls(handoff.messages), []);
});

test("a mixed valid and invalid question batch keeps the valid placeholder for the retry, then closes it as interrupted", async (t) => {
  const { sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe", probeArgs, { id: "valid" }),
        fauxToolCall("probe", invalidProbeArgs, { id: "invalid" }),
      ],
      toolUse
    ),
    (context) => {
      const tail = context.messages.slice(-3);
      assert.equal(tail[0]?.role, "assistant");
      assert.ok(
        tail[1]?.role === "toolResult" && tail[1].toolCallId === "valid"
      );
      assert.equal(tail[1].isError, false);
      assert.ok(
        tail[2]?.role === "toolResult" && tail[2].toolCallId === "invalid"
      );
      assert.equal(tail[2].isError, true);
      return fauxAssistantMessage(
        fauxToolCall("probe", probeArgs, { id: "valid" }),
        toolUse
      );
    },
  ]);
  const session = await create(sessions);
  await send(session, "m1", start1);
  const view = session.view().record;
  assert.deepEqual(
    view.questions.map((state) => state.kind),
    ["rejected", "pending"]
  );
  const [, , second] = view.entries.filter((entry) => entry.kind !== "user");
  assert.ok(second?.kind === "tool" && second.message.isError);
  assert.equal(
    history(view).filter((item) => item.kind === "question").length,
    1
  );
});

test("every request is rebuilt from the committed record under one leading system message that is never saved", async (t) => {
  const prompt = await loadProbePrompt(promptsDirectory);
  let session: Awaited<ReturnType<typeof create>> | undefined;
  const requests: { messages: unknown[]; committed: unknown[] }[] = [];
  const respond =
    (reply: AssistantMessage) =>
    (context: { messages: readonly unknown[] }) => {
      assert.ok(session);
      requests.push({
        committed: [...projectHistory(session.view().record)],
        messages: [...context.messages],
      });
      return reply;
    };
  const { labs, sessions } = await start(t, [
    respond(
      fauxAssistantMessage(
        fauxToolCall("probe", probeArgs, { id: "q" }),
        toolUse
      )
    ),
    respond(fauxAssistantMessage("Good. Next.")),
  ]);
  session = await create(sessions);
  await send(session, "m1", start1);
  await send(session, "a1", {
    answer: { kind: "submit", values: ["many"] },
    kind: "answer",
    question: only(pending(session.view().record)),
  });
  assert.equal(requests.length, 2);
  for (const { committed, messages } of requests) {
    const [system, ...rest] = messages;
    assert.ok(
      typeof system === "object" &&
        system !== null &&
        "role" in system &&
        system.role === "system" &&
        "content" in system &&
        system.content === prompt
    );
    assert.ok(
      "toolsAdded" in system &&
        Array.isArray(system.toolsAdded) &&
        system.toolsAdded.map((tool: { name: string }) => tool.name).join() ===
          "probe,ask_user_question,probe_done"
    );
    assert.deepEqual(rest, committed);
  }
  const saved = JSON.parse(
    await readFile(sessionFile(labs, session.id), "utf8")
  );
  assert.ok(
    saved.entries.every(
      (entry: { message?: { role: string } }) =>
        entry.message?.role !== "system"
    )
  );
});
