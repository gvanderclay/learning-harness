import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { validateToolArguments } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { StreamEvent } from "@learning-harness/contract";
import { faux } from "@learning-harness/models";
import { phase } from "@learning-harness/phases";
import { questionFromCall, questionTools } from "@learning-harness/questions";
import * as sessionPackage from "../src/index.ts";
import { SessionNotFoundError, Sessions } from "../src/index.ts";
import {
  create,
  doneArgs,
  id,
  pending,
  probeArgs,
  promptsDirectory,
  send,
  start,
} from "./support.ts";

const start1 = { kind: "message", text: "Start this lab." } as const;
const toolUse = { stopReason: "toolUse" } as const;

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
  console.log(JSON.stringify({ late, outcome }));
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
      reopened: {
        last: reopened.view().record.entries.at(-1)?.kind,
        recovery: reopened.view().recovery,
        turn: reopened.view().record.turn,
      },
      requestedAtClose: atClose,
      requestedLater: requested,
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
      questionEvents: events.filter((event) => event.type === "question")
        .length,
      questions: view.questions.length,
      recovery: session.view().recovery,
      remaining: scripted.remainingResponses(),
      result:
        result?.kind === "tool"
          ? {
              details: result.message.details,
              isError: result.message.isError,
              text: result.message.content,
            }
          : null,
      turn: view.turn,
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
      pending: pending(view),
      phase: phase(view).kind,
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
