import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { create, start } from "./support.ts";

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
