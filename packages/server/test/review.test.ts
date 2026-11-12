import assert from "node:assert/strict";
import { mkdir, readFile, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  command,
  fixture,
  headers,
  historicalSession,
  probeArgs,
  settled,
  snapshot,
} from "./support.ts";

const privateFields = /correctValues|explanation|PRIVATE|dontKnow/u;
const explanation = /PRIVATE/u;

it("review API is inert, private before commit, strict about ratings, and retry-safe", async (t) => {
  const { app, core, sessions, labs } = await fixture(t, [
    fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const id = await historicalSession(sessions, labs, "review");
  await command(app, id, "m", { kind: "message", text: "Start." });
  await settled(sessions, id);
  const pending = (await snapshot(app, id)).history.find(
    (h) => h.kind === "question"
  );
  assert.ok(pending?.kind === "question");
  const post = (payload: object) =>
    app.inject({
      headers,
      method: "POST",
      payload,
      url: "/v1/review/commands",
    });
  assert.equal(
    (
      await post({
        id: "no",
        kind: "enroll",
        questionId: pending.id,
        sessionId: id,
      })
    ).statusCode,
    400
  );
  await command(app, id, "a", {
    answer: { dontKnow: true, kind: "submit" },
    kind: "answer",
    question: pending.id,
  });
  await settled(sessions, id);
  const savedPath = join(labs, ".learning-harness", "sessions", `${id}.json`);
  const saved = await readFile(savedPath, "utf8");
  const enroll = {
    id: "e",
    kind: "enroll",
    questionId: pending.id,
    sessionId: id,
  };
  const enrolled = await post(enroll);
  assert.equal(enrolled.statusCode, 200, enrolled.body);
  const { item } = enrolled.json();
  assert.deepEqual((await post(enroll)).json(), enrolled.json());
  assert.equal(
    (await post({ ...enroll, questionId: "different" })).statusCode,
    409
  );
  assert.equal(
    (await post({ id: "early", itemId: item.id, kind: "start", version: 0 }))
      .statusCode,
    409
  );
  // Move only the test clock boundary in a valid on-disk aggregate, then explicitly reopen it.
  const progressPath = join(labs, ".learning-harness", "progress.json");
  const progress = JSON.parse(await readFile(progressPath, "utf8"));
  progress.items[0].dueAt = 0;
  await writeFile(progressPath, JSON.stringify(progress));
  const count = core.state.callCount;
  const list = await app.inject({ headers, url: "/v1/review" });
  assert.equal(list.statusCode, 200);
  const started = await post({
    id: "start",
    itemId: item.id,
    kind: "start",
    version: 0,
  });
  assert.equal(started.statusCode, 200, started.body);
  assert.doesNotMatch(started.body, privateFields);
  const { attempt } = started.json();
  const inbox = await app.inject({ headers, url: "/v1/review" });
  assert.doesNotMatch(inbox.body, privateFields);
  const input = {
    answer: { dontKnow: true, kind: "submit" },
    attemptId: attempt.id,
    id: "submit",
    kind: "answer",
    version: attempt.version,
  };
  assert.equal((await post({ ...input, rating: "good" })).statusCode, 400);
  const blocker = `${progressPath}.${process.pid}.tmp`;
  await mkdir(blocker);
  const failed = await post(input);
  assert.equal(failed.statusCode, 503);
  assert.doesNotMatch(failed.body, privateFields);
  await rmdir(blocker);
  const reopened = await app.inject({ headers, url: "/v1/review" });
  assert.equal(reopened.statusCode, 200);
  assert.doesNotMatch(reopened.body, privateFields);
  assert.equal(reopened.json().pending.length, 1);
  const result = await post(input);
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.json().answer.correct, false);
  assert.match(result.body, explanation);
  assert.deepEqual((await post(input)).json(), result.json());
  assert.equal((await post({ ...input, id: "other" })).statusCode, 409);
  assert.equal(core.state.callCount, count);
  assert.equal(await readFile(savedPath, "utf8"), saved);
  const suspend = await post({
    id: "s",
    itemId: item.id,
    kind: "suspend",
    reason: "Ambiguous wording",
    version: 2,
  });
  assert.equal(suspend.statusCode, 200);
  assert.equal(suspend.json().item.suspension.reason, "Ambiguous wording");
  assert.equal((await app.inject("/v1/review")).statusCode, 401);
});
