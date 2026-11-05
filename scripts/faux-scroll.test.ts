import assert from "node:assert/strict";
import { test } from "node:test";
import { start } from "../packages/session/test/support.ts";
import { settlePreviewCommand } from "./faux-preview.ts";
import { prepareScrollPreview, scrollResponse } from "./faux-scroll.ts";

test("scroll preview saves a reveal and long history; append uses an ordinary message", async (t) => {
  const { sessions, scripted } = await start(
    t,
    Array.from({ length: 4 }, () => scrollResponse)
  );
  const id = await prepareScrollPreview(sessions);
  const session = await sessions.open(id);
  const snapshot = async () => {
    const feed = await session.watch();
    try {
      for await (const event of feed.events) {
        if (event.type === "snapshot") {
          return event.snapshot;
        }
      }
      throw new Error("Missing snapshot");
    } finally {
      feed.close();
    }
  };
  const initial = await snapshot();
  const serialized = JSON.stringify(initial.history);
  assert.ok(serialized.includes("Passage-32"));
  assert.ok(serialized.includes("Explanation-12"));
  assert.equal(
    session.view().record.questions.some((item) => item.kind === "pending"),
    false
  );
  assert.equal(scripted.remainingResponses(), 2);
  await settlePreviewCommand(session, { kind: "message", text: "Append now" });
  const updated = await snapshot();
  assert.ok(JSON.stringify(updated.history).includes("Append 1-08"));
  assert.deepEqual(
    updated.history.slice(0, initial.history.length),
    initial.history
  );
  assert.equal(scripted.remainingResponses(), 1);
});
