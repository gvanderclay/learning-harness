import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { sourceFolder } from "../packages/session/test/helpers/probe.ts";
import { start } from "../packages/session/test/support.ts";
import { conversationResponse } from "./faux-practice.ts";
import {
  fauxLaunchMode,
  preparePracticePreview,
  prepareQuestionPreview,
} from "./faux-preview.ts";
import { scrollJourneyResponse } from "./faux-scroll.ts";

const usageError = /Usage/u;
const missingQuestionError = /without a saved pending probe/u;
const timeoutError = /timed out/u;

test("preview is explicit and cannot be combined with integration tests", () => {
  assert.equal(fauxLaunchMode([]), "app");
  assert.equal(fauxLaunchMode(["--test"]), "test");
  assert.equal(fauxLaunchMode(["--preview", "question"]), "question");
  assert.equal(fauxLaunchMode(["--preview", "scroll"]), "scroll");
  assert.equal(fauxLaunchMode(["--preview", "practice"]), "practice");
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
  const source = await sourceFolder(t);
  const journey = scrollJourneyResponse({
    path: join(source, "guide.md"),
    quote: "Single-flight collapses concurrent misses into one database read",
  });
  const { sessions, scripted } = await start(
    t,
    Array.from({ length: 30 }, () => journey),
    undefined,
    source
  );
  const id = await prepareQuestionPreview(sessions);
  const remaining = scripted.remainingResponses();
  const session = await sessions.open(id);
  const { record } = session.view();
  assert.equal(record.kind, "learning");
  assert.equal(record.lab, undefined);
  assert.equal(record.turn.kind, "settled");
  assert.equal(record.questions.length, 1);
  assert.equal(record.questions[0]?.kind, "pending");
  assert.ok(remaining > 0, "the scripted preview consumed real gate requests");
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
  assert.equal(scripted.remainingResponses(), remaining);
});

test("practice preview follows real probe/plan/create APIs and reveals no private commitment", async (t) => {
  const source = await sourceFolder(t);
  const journey = scrollJourneyResponse({
    path: join(source, "guide.md"),
    quote: "Single-flight collapses concurrent misses into one database read",
  });
  const response = (context: Parameters<typeof journey>[0]) =>
    conversationResponse(context) ?? journey(context);
  const { sessions } = await start(
    t,
    Array.from({ length: 40 }, () => response),
    undefined,
    source
  );
  const practice = await sessions.open(await preparePracticePreview(sessions));
  assert.equal(practice.view().record.kind, "practice");
  assert.ok(practice.view().record.practice);
  const feed = await practice.watch();
  for await (const event of feed.events) {
    if (event.type === "snapshot") {
      assert.equal(event.snapshot.phase, "practice");
      assert.ok(
        event.snapshot.history.some((item) => item.kind === "practice-problem")
      );
      assert.equal(
        JSON.stringify(event).includes("SYNTHETIC PRIVATE PRACTICE SOLUTION"),
        false
      );
    }
    if (event.type === "agent_end") {
      break;
    }
  }
  feed.close();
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
