import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { snapshot } from "../src/history.ts";
import {
  askArgs,
  create,
  historical,
  id,
  labsDirectory,
  promptsDirectory,
  savedText,
  send,
  sessionFile,
  settled,
  start,
  startSessions,
} from "./support.ts";

const privateError = /PRIVATE|Cloudflare|DOCTYPE/u;
const savedError = /PRIVATE|Cloudflare|"stopReason"\s*:\s*"error"/u;
const opening = { kind: "message", text: "Teach me caching." } as const;
const outage =
  "Mistral API error (502): <!DOCTYPE html><html>Cloudflare Bad gateway PRIVATE</html>";
const failed = () =>
  fauxAssistantMessage("", { errorMessage: outage, stopReason: "error" });
const card = () =>
  fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
    stopReason: "toolUse",
  });

test("a transient returned or thrown 502 retries in the same turn without failed context or a saved error reply", async (t) => {
  for (const variant of ["returned", "thrown", "reset"] as const) {
    const thrown = variant === "thrown";
    // biome-ignore lint/performance/noAwaitInLoops: isolate each provider script and store.
    await t.test(variant, async (st) => {
      const labs = await labsDirectory(st);
      let context: Context | undefined;
      const scripted = faux([
        ...(thrown ? [] : [failed()]),
        ...(variant === "reset"
          ? [
              failed(),
              failed(),
              fauxAssistantMessage(fauxToolCall("ls", {}), {
                stopReason: "toolUse",
              }),
              failed(),
              failed(),
              failed(),
            ]
          : []),
        (current) => {
          context = current;
          return card();
        },
      ]);
      let calls = 0;
      const sessions = await startSessions({
        labsDirectory: labs,
        models: {
          ...scripted.runtime,
          retryBaseDelayMs: 0,
          stream: (...args) => {
            calls += 1;
            if (thrown && calls === 1) {
              throw new Error(outage);
            }
            return scripted.runtime.stream(...args);
          },
        },
        promptsDirectory,
      });
      st.after(() => sessions.close());
      const session = await historical(sessions, labs, "retry");
      await session.submit({ action: opening, id: id("start") });
      const events = await settled(session);
      assert.equal(calls, variant === "reset" ? 8 : 2);
      assert.deepEqual(session.view().record.turn, {
        id: "turn:start",
        kind: "settled",
        outcome: "complete",
      });
      assert.equal(session.view().recovery.kind, "none");
      assert.equal(session.view().record.questions.length, 1);
      assert.ok(context);
      assert.ok(
        !context.messages.some(
          (message) =>
            message.role === "assistant" && message.stopReason === "error"
        )
      );
      assert.doesNotMatch(JSON.stringify(context), privateError);
      assert.doesNotMatch(await savedText(labs, session.id), savedError);
      assert.doesNotMatch(JSON.stringify(events), privateError);
      assert.equal(
        events.filter((event) => event.type === "agent_start").length,
        1
      );
    });
  }
});

test("non-retryable authentication, quota and validation errors fail immediately", async (t) => {
  for (const errorMessage of [
    "401 Unauthorized",
    "429 insufficient_quota billing",
    "400 validation error",
    "403 Forbidden",
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: isolate each provider script and store.
    await t.test(errorMessage, async (st) => {
      const { sessions, scripted } = await start(st, [
        fauxAssistantMessage("", { errorMessage, stopReason: "error" }),
        card(),
      ]);
      const session = await create(sessions);
      await send(session, "start", opening);
      assert.equal(scripted.remainingResponses(), 1);
      assert.equal(session.view().recovery.kind, "reply-failed");
    });
  }
});

test("Stop during backoff cancels immediately; a backoff disk snapshot reopens as interrupted without inference", async (t) => {
  const labs = await labsDirectory(t);
  const scripted = faux([failed(), card()]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: { ...scripted.runtime, retryBaseDelayMs: 60_000 },
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "backoff");
  await session.submit({ action: opening, id: id("start") });
  const feed = await session.watch();
  for await (const event of feed.events) {
    if (
      event.type === "text_delta" &&
      event.mode === "replace" &&
      !event.text
    ) {
      break;
    }
  }
  feed.close();
  // The terminal faux event has finished; the helper is sleeping, not in the provider.
  await setImmediate();
  assert.equal(scripted.remainingResponses(), 1);
  const crashSnapshot = await savedText(labs, session.id);
  assert.equal(JSON.parse(crashSnapshot).turn.kind, "unfinished");
  await session.abort();
  assert.equal(scripted.remainingResponses(), 1);
  assert.deepEqual(session.view().record.turn, {
    id: "turn:start",
    kind: "settled",
    outcome: "aborted",
  });
  assert.equal(session.view().recovery.kind, "reply-aborted");

  // Same save-snapshot/reopen convention as crash.test.ts; no subprocess crash harness.
  const reopenedLabs = await labsDirectory(t);
  const path = sessionFile(reopenedLabs, session.id);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, crashSnapshot);
  const later = await start(t, [card()], reopenedLabs);
  const reopened = await later.sessions.open(session.id);
  await settled(reopened);
  assert.equal(reopened.view().recovery.kind, "continue-required");
  assert.equal(later.scripted.remainingResponses(), 1);
  await send(reopened, "continue", { kind: "continue" });
  assert.equal(later.scripted.remainingResponses(), 0);
  assert.equal(reopened.view().recovery.kind, "none");
});

test("three exhausted retries settle reply-failed with safe wire text and manual Continue still works", async (t) => {
  const labs = await labsDirectory(t);
  const scripted = faux([failed(), failed(), failed(), failed(), card()]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: { ...scripted.runtime, retryBaseDelayMs: 0 },
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "exhausted");
  await session.submit({ action: opening, id: id("start") });
  const events = await settled(session);
  assert.equal(scripted.remainingResponses(), 1);
  assert.equal(session.view().recovery.kind, "reply-failed");
  assert.deepEqual(session.view().record.turn, {
    id: "turn:start",
    kind: "settled",
    outcome: "failed",
  });
  assert.equal(
    session
      .view()
      .record.entries.filter(
        (entry) =>
          entry.kind === "assistant" && entry.message.stopReason === "error"
      ).length,
    1
  );
  const wire = snapshot(session.view());
  const reply = wire.history.find(
    (item) => item.kind === "text" && item.author === "tutor"
  );
  assert.ok(
    reply?.kind === "text" &&
      reply.failed &&
      reply.text.includes("Your saved input is kept.")
  );
  assert.doesNotMatch(JSON.stringify([events, wire]), privateError);
  assert.ok(
    events.some(
      (event) =>
        event.type === "error" && event.message.includes("could not finish")
    )
  );
  await send(session, "continue", { kind: "continue" });
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(session.view().recovery.kind, "none");
});
