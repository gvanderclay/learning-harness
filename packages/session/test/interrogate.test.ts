import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import * as sessionPackage from "../src/index.ts";
import { SessionNotFoundError, Sessions } from "../src/index.ts";
import { create, id, promptsDirectory, start } from "./support.ts";

const start1 = { kind: "message", text: "Start this lab." } as const;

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
