import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { SessionId } from "@learning-harness/record";
import { SessionNotFoundError } from "../src/index.ts";
import { afterEachSave, create, id, start } from "./support.ts";

const message = { kind: "message", text: "Start this lab." } as const;
const closedError = /closed/u;

function counted(reply = "Reply after shutdown.") {
  const counter = { requested: 0 };
  return {
    counter,
    step: () => {
      counter.requested += 1;
      return fauxAssistantMessage(reply);
    },
  };
}

const sessionIdPattern = /^[0-9a-f]{32}$/u;
function isSessionId(value: string): value is SessionId {
  return sessionIdPattern.test(value);
}

test("the package exposes session handles, read-only diagnostics and typed boundary failures, and opening an unknown id is SessionNotFoundError", async (t) => {
  const exported = await import("../src/index.ts");
  assert.deepEqual(Object.keys(exported).toSorted(), [
    "CourseLessonBoundError",
    "CourseRemovalError",
    "LessonMaterialError",
    "Session",
    "SessionAccessError",
    "SessionNotFoundError",
    "Sessions",
    "debugSession",
  ]);
  const { sessions } = await start(t, []);
  const unknown = "0".repeat(32);
  assert.ok(isSessionId(unknown));
  await assert.rejects(sessions.open(unknown), SessionNotFoundError);
});

test("closing the manager ends every feed at once, including a reader already waiting, and refuses later watch, submit, create and open", async (t) => {
  const { sessions } = await start(t, [fauxAssistantMessage("unused")]);
  const session = await create(sessions);
  const feed = await session.watch();
  const iterator = feed.events[Symbol.asyncIterator]();
  assert.equal((await iterator.next()).value?.type, "snapshot");
  assert.equal((await iterator.next()).value?.type, "agent_end");
  const waiting = iterator.next();
  const closing = sessions.close();
  const outcome = await Promise.race([
    waiting,
    delay(1000, "still waiting after 1 s"),
  ]);
  assert.deepEqual(outcome, { done: true, value: undefined });
  await closing;
  await assert.rejects(session.watch(), closedError);
  await assert.rejects(
    session.submit({ action: message, id: id("m1") }),
    closedError
  );
  await assert.rejects(create(sessions), closedError);
  await assert.rejects(sessions.open(session.id), closedError);
});

test("closing twice, or again after it finished, ends the same way", async (t) => {
  const { labs, sessions } = await start(t, []);
  await create(sessions);
  await Promise.all([sessions.close(), sessions.close()]);
  await sessions.close();
  const { sessions: next } = await start(t, [], labs);
  assert.ok(await create(next), "the store lease was released");
});

test("a command submitted after close starts never reaches the model and saves nothing", async (t) => {
  const { counter, step } = counted();
  const { labs, sessions } = await start(t, [step]);
  const session = await create(sessions);
  const closing = sessions.close();
  const submitted = session.submit({ action: message, id: id("m1") });
  await closing;
  await assert.rejects(submitted, closedError);
  await delay(50);
  assert.equal(counter.requested, 0);
  const { sessions: later } = await start(t, [], labs);
  const reopened = (await later.open(session.id)).view().record;
  assert.deepEqual(reopened.entries, []);
  assert.equal(reopened.turn.kind, "none");
});

test("a command already saving when close starts keeps its receipt but never starts its turn; reopening requires Continue", async (t) => {
  const { counter, step } = counted();
  const { labs, sessions } = await start(t, [step]);
  const session = await create(sessions);
  let closing: Promise<void> | undefined;
  const stop = afterEachSave(t, () => {
    closing ??= sessions.close();
  });
  const outcome = await session.submit({ action: message, id: id("m1") });
  stop();
  assert.ok(closing);
  await closing;
  assert.ok(outcome.kind === "accepted" && !outcome.replay);
  await delay(50);
  assert.equal(counter.requested, 0);
  const { sessions: later } = await start(t, [], labs);
  const reopened = await later.open(session.id);
  assert.equal(reopened.view().record.entries.at(-1)?.id, "input:m1");
  assert.equal(reopened.view().recovery.kind, "continue-required");
  assert.deepEqual(await reopened.submit({ action: message, id: id("m1") }), {
    kind: "accepted",
    receipt: outcome.receipt,
    replay: true,
  });
});

test("closing during a turn aborts it and waits for it, so no request starts after close resolves", {
  timeout: 10_000,
}, async (t) => {
  let reached: () => void = () => undefined;
  const requesting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const { counter, step } = counted();
  const { labs, sessions } = await start(t, [
    (_context, options) =>
      new Promise((resolve) => {
        options?.signal?.addEventListener("abort", () =>
          resolve(fauxAssistantMessage("never streamed"))
        );
        reached();
      }),
    step,
  ]);
  const session = await create(sessions);
  const feed = await session.watch();
  const events = (async () => {
    const seen: string[] = [];
    for await (const event of feed.events) {
      seen.push(event.type);
    }
    return seen;
  })();
  await session.submit({ action: message, id: id("m1") });
  await requesting;
  await sessions.close();
  assert.ok(
    !(await events).includes("error"),
    "the feed ends without an error"
  );
  await delay(50);
  assert.equal(counter.requested, 0);
  const { sessions: later } = await start(t, [], labs);
  const reopened = await later.open(session.id);
  assert.equal(reopened.view().recovery.kind, "continue-required");
});

for (const call of ["create", "open"] as const) {
  test(`a ${call} still running when close starts never hands out a session`, async (t) => {
    const { labs, sessions } = await start(t, []);
    const existing = await create(sessions);
    await sessions.close();
    const { sessions: next } = await start(t, [], labs);
    const pending =
      call === "create"
        ? next.createLearning({ createId: "another", mechanics: "choice" })
        : next.open(existing.id);
    const closing = next.close();
    await assert.rejects(pending, closedError);
    await closing;
  });
}
