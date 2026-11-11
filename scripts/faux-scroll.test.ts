import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { sourceFolder } from "../packages/session/test/helpers/probe.ts";
import { start } from "../packages/session/test/support.ts";
import { settlePreviewCommand } from "./faux-preview.ts";
import { prepareScrollPreview, scrollJourneyResponse } from "./faux-scroll.ts";

const APPEND_PASSAGE = /Append \d+-08/u;

test("scroll preview saves a reveal and long history; append uses an ordinary message", async (t) => {
  const source = await sourceFolder(t);
  const journey = scrollJourneyResponse({
    path: join(source, "guide.md"),
    quote: "Single-flight collapses concurrent misses into one database read",
  });
  const { sessions, scripted } = await start(
    t,
    Array.from({ length: 40 }, () => journey),
    undefined,
    source
  );
  const id = await prepareScrollPreview(sessions);
  const remaining = scripted.remainingResponses();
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
  assert.ok(remaining > 0);
  await settlePreviewCommand(session, { kind: "message", text: "Append now" });
  const updated = await snapshot();
  assert.match(JSON.stringify(updated.history), APPEND_PASSAGE);
  assert.deepEqual(
    updated.history.slice(0, initial.history.length),
    initial.history
  );
  assert.equal(scripted.remainingResponses(), remaining - 1);
});
