import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Message } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { StreamEvent } from "@learning-harness/contract";
import { phase } from "@learning-harness/phases";
import { questionFromCall, questionTools } from "@learning-harness/questions";
import { validateToolArguments } from "@earendil-works/pi-ai";
import { RecordSaveError } from "@learning-harness/record";
import * as sessionPackage from "../src/index.ts";
import { SessionNotFoundError, Sessions } from "../src/index.ts";
import { faux } from "@learning-harness/models";
import {
  afterEachSave,
  promptsDirectory,
  answer,
  create,
  doneArgs,
  failSave,
  id,
  labsDirectory,
  pending,
  probeArgs,
  send,
  sessionFile,
  start,
} from "./support.ts";

const start1 = { kind: "message", text: "Start this lab." } as const;
const toolUse = { stopReason: "toolUse" } as const;

/** Tool calls in a request that no later toolResult answers; providers reject such a request. */
function unansweredCalls(messages: readonly Message[]): string[] {
  const answered = new Set(
    messages.flatMap((message) =>
      message.role === "toolResult" ? [message.toolCallId] : []
    )
  );
  return messages.flatMap((message) =>
    message.role === "assistant"
      ? message.content.flatMap((block) =>
          block.type === "toolCall" && !answered.has(block.id) ? [block.id] : []
        )
      : []
  );
}

async function firstEvents(
  feed: { readonly events: AsyncIterable<StreamEvent> },
  until: StreamEvent["type"]
): Promise<StreamEvent[]> {
  const seen: StreamEvent[] = [];
  for await (const event of feed.events) {
    seen.push(event);
    if (event.type === until) {
      break;
    }
  }
  return seen;
}

function concludeThenAsk() {
  return [
    fauxAssistantMessage(
      fauxToolCall("probe_done", doneArgs, { id: "d" }),
      toolUse
    ),
    fauxAssistantMessage(
      [
        fauxText("One more thing."),
        fauxToolCall("probe", probeArgs, { id: "q" }),
      ],
      toolUse
    ),
    fauxAssistantMessage("never requested"),
  ];
}

test("F1: a crash after saving a post-conclusion question, before its refusal, reopens to teacher-ready with no card and a complete handoff", async (t) => {
  const snapshots: string[] = [];
  const { sessions } = await start(t, concludeThenAsk());
  const session = await create(sessions);
  const stop = afterEachSave(t, async (path) => {
    snapshots.push(await readFile(path, "utf8"));
  });
  await send(session, "m1", start1);
  stop();
  const crashed = snapshots.find((text) => {
    const file = JSON.parse(text);
    const last = file.entries.at(-1);
    return (
      last?.kind === "assistant" &&
      last.questions.length > 0 &&
      file.entries.some(
        (entry: {
          kind: string;
          message?: { toolName?: string; isError?: boolean };
        }) =>
          entry.kind === "tool" &&
          entry.message?.toolName === "probe_done" &&
          entry.message.isError === false
      )
    );
  });
  assert.ok(
    crashed,
    "a save holds the post-conclusion question before its refusal"
  );

  const labs = await labsDirectory(t);
  const file = sessionFile(labs, session.id);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, crashed);
  const { sessions: later } = await start(t, [], labs);
  const restored = await later.open(session.id);
  const view = restored.view().record;
  const feed = await restored.watch();
  const connected = await firstEvents(feed, "agent_end");
  feed.close();
  const refused = await restored.submit({
    action: answer(pending(view)[0] ?? ("none" as never), ["many"]),
    id: id("a1"),
  });
  const handoff = restored.teacherHandoff();
  console.log(
    JSON.stringify({
      phase: phase(view).kind,
      pending: pending(view),
      turn: view.turn,
      connected: connected.map((event) => event.type),
      answer: refused,
      handoffUnanswered: handoff ? unansweredCalls(handoff.messages) : null,
    })
  );
  assert.equal(phase(view).kind, "plan");
  assert.deepEqual(pending(view), [], "no card survives past the conclusion");
  assert.ok(handoff);
  assert.deepEqual(
    unansweredCalls(handoff.messages),
    [],
    "every call in the teacher handoff has a result"
  );
});

test("F1b: a failed save of the post-conclusion refusal (no process crash) reopens to the same unanswerable card", async (t) => {
  const { sessions } = await start(t, concludeThenAsk());
  const session = await create(sessions);
  // Saves after create: input, probe_done call, conclusion, closing question, refusal, settle.
  failSave(t, 5, "unchanged");
  await session.submit({ action: start1, id: id("m1") }).catch(() => undefined);
  await delay(200);
  await assert.rejects(session.watch(), RecordSaveError);
  const reopened = await sessions.open(session.id);
  const view = reopened.view().record;
  const handoff = reopened.teacherHandoff();
  console.log(
    JSON.stringify({
      phase: phase(view).kind,
      pending: pending(view),
      handoffUnanswered: handoff ? unansweredCalls(handoff.messages) : null,
    })
  );
  assert.equal(phase(view).kind, "plan");
  assert.deepEqual(pending(view), []);
  assert.ok(handoff);
  assert.deepEqual(unansweredCalls(handoff.messages), []);
});

test("F2: Sessions.close ends every open feed", async (t) => {
  const { sessions } = await start(t, [fauxAssistantMessage("Hello.")]);
  const session = await create(sessions);
  const feed = await session.watch();
  const iterator = feed.events[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.type, "snapshot");
  assert.equal((await iterator.next()).value?.type, "agent_end");
  const next = iterator.next();
  await sessions.close();
  const outcome = await Promise.race([
    next,
    delay(1000, "still open after 1s"),
  ]);
  let late: unknown = "rejected";
  try {
    const afterClose = await session.watch();
    late = "watch after close returned a feed";
    afterClose.close();
  } catch {
    late = "rejected";
  }
  console.log(JSON.stringify({ outcome, late }));
  assert.deepEqual(outcome, { done: true, value: undefined });
  assert.equal(late, "rejected");
});

test("F3: a command submitted while Sessions.close runs never reaches the model after close resolves", async (t) => {
  let requested = 0;
  const { labs, sessions } = await start(t, [
    () => {
      requested += 1;
      return fauxAssistantMessage("Reply after shutdown.");
    },
  ]);
  const session = await create(sessions);
  const closing = sessions.close();
  const submitted = session.submit({ action: start1, id: id("m1") }).then(
    (outcome) => outcome,
    (error: unknown) => ({ error: String(error) })
  );
  await closing;
  const atClose = requested;
  const outcome = await submitted;
  await delay(300);
  const after = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  });
  t.after(() => after.close());
  const reopened = await after.open(session.id);
  console.log(
    JSON.stringify({
      outcome,
      requestedAtClose: atClose,
      requestedLater: requested,
      reopened: {
        turn: reopened.view().record.turn,
        recovery: reopened.view().recovery,
        last: reopened.view().record.entries.at(-1)?.kind,
      },
    })
  );
  assert.equal(
    requested,
    0,
    "no provider request starts after the session manager closed"
  );
});

test("F4: a question call Pi executes as valid but the record judged invalid ends the turn with no card", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxText("Quick check before we start."),
        fauxToolCall("probe", { ...probeArgs, details: null }, { id: "q" }),
      ],
      toolUse
    ),
    fauxAssistantMessage("Thanks, retried."),
  ]);
  const session = await create(sessions);
  const feed = await session.watch();
  const events: StreamEvent[] = [];
  const reading = (async () => {
    for await (const event of feed.events) {
      events.push(event);
    }
  })();
  await send(session, "m1", start1);
  feed.close();
  await reading;
  const view = session.view().record;
  const result = view.entries.find(
    (entry) => entry.kind === "tool" && entry.message.toolCallId === "q"
  );
  console.log(
    JSON.stringify({
      pending: pending(view),
      questions: view.questions.length,
      result:
        result?.kind === "tool"
          ? {
              details: result.message.details,
              isError: result.message.isError,
              text: result.message.content,
            }
          : null,
      turn: view.turn,
      recovery: session.view().recovery,
      remaining: scripted.remainingResponses(),
      questionEvents: events.filter((event) => event.type === "question")
        .length,
    })
  );
  assert.ok(
    pending(view).length === 1 || scripted.remainingResponses() === 0,
    "the learner gets the card, or the model gets an error result and retries"
  );
});

test("F4 root cause: the record's questionFromCall and Pi's validated execute disagree on an optional null", () => {
  const call = {
    arguments: { ...probeArgs, details: null },
    id: "q",
    name: "probe",
    type: "toolCall" as const,
  };
  const recorded = questionFromCall(call, { assistantId: "a", ordinal: 0 }, 0);
  const [tool] = questionTools("choice");
  assert.ok(tool);
  const prepared = {
    ...call,
    arguments: tool.prepareArguments?.(call.arguments) as Record<
      string,
      unknown
    >,
  };
  const validated = validateToolArguments(tool, prepared);
  console.log(JSON.stringify({ recorded, validated }));
  assert.equal(
    recorded.kind,
    "valid",
    "the record keeps a card for every question Pi will pose"
  );
});

test("F4b: probe_done concludes beside a question Pi posed in the same batch when the record judged it invalid", async (t) => {
  const { sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe", { ...probeArgs, details: null }, { id: "q" }),
        fauxToolCall("probe_done", doneArgs, { id: "d" }),
      ],
      toolUse
    ),
    fauxAssistantMessage("Your edge is bracketed."),
  ]);
  const session = await create(sessions);
  await send(session, "m1", start1);
  const view = session.view().record;
  console.log(
    JSON.stringify({
      phase: phase(view).kind,
      pending: pending(view),
      tools: view.entries.flatMap((e) =>
        e.kind === "tool"
          ? [[e.message.toolName, e.message.isError, e.message.details]]
          : []
      ),
    })
  );
  assert.equal(
    phase(view).kind,
    "probe",
    "a posed question in the batch blocks the conclusion"
  );
});

test("boundary check (passes): SessionNotFoundError is the only added runtime export; decide stays package-private", async (t) => {
  assert.deepEqual(Object.keys(sessionPackage).toSorted(), [
    "Session",
    "SessionNotFoundError",
    "Sessions",
  ]);
  const { sessions } = await start(t, []);
  await assert.rejects(
    sessions.open("0".repeat(32) as never),
    SessionNotFoundError
  );
  await assert.rejects(
    sessions.open("../escape" as never),
    SessionNotFoundError
  );
});
