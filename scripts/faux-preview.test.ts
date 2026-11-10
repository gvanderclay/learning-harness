import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { probeArgs, start } from "../packages/session/test/support.ts";
import { fauxLaunchMode, prepareQuestionPreview } from "./faux-preview.ts";

const usageError = /Usage/u;
const missingQuestionError = /without a saved pending probe/u;
const timeoutError = /timed out/u;

test("preview is explicit and cannot be combined with integration tests", () => {
  assert.equal(fauxLaunchMode([]), "app");
  assert.equal(fauxLaunchMode(["--test"]), "test");
  assert.equal(fauxLaunchMode(["--preview", "question"]), "question");
  assert.equal(fauxLaunchMode(["--preview", "scroll"]), "scroll");
  for (const args of [
    ["--preview"],
    ["--preview", "submitted"],
    ["--test", "--preview", "question"],
    ["--typo"],
  ]) {
    assert.throws(() => fauxLaunchMode(args), usageError);
  }
});

test("preview prepares one saved unanswered probe and reopening does not run again", async (t) => {
  const { sessions, scripted } = await start(t, [
    fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Unused"),
  ]);
  const id = await prepareQuestionPreview(sessions);
  const session = await sessions.open(id);
  const { record } = session.view();
  assert.equal(record.kind, "learning");
  assert.equal(record.lab, undefined);
  assert.equal(record.turn.kind, "settled");
  assert.equal(record.questions.length, 1);
  assert.equal(record.questions[0]?.kind, "pending");
  assert.equal(scripted.remainingResponses(), 1);
  const feed = await session.watch();
  try {
    for await (const event of feed.events) {
      if (event.type === "snapshot") {
        const question = event.snapshot.history.find(
          (item) => item.kind === "question"
        );
        assert.ok(question?.kind === "question");
        assert.equal(question.question.kind, "probe");
        assert.equal(question.answer, undefined);
        assert.equal(question.reveal, undefined);
      }
      if (event.type === "agent_end") {
        break;
      }
    }
  } finally {
    feed.close();
  }
  assert.equal(scripted.remainingResponses(), 1);
});

test("a settled turn without a question is not a successful preview", async (t) => {
  const { sessions } = await start(t, [fauxAssistantMessage("No question.")]);
  await assert.rejects(prepareQuestionPreview(sessions), missingQuestionError);
});

test("preview readiness times out instead of hanging on a running turn", async (t) => {
  const { sessions } = await start(t, [
    (_context, options) =>
      new Promise((resolve) => {
        const finish = () =>
          resolve(fauxAssistantMessage("Stopped", { stopReason: "aborted" }));
        if (options?.signal?.aborted) {
          finish();
        } else {
          options?.signal?.addEventListener("abort", finish, { once: true });
        }
      }),
  ]);
  await assert.rejects(prepareQuestionPreview(sessions, 20), timeoutError);
});
