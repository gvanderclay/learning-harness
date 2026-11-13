import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFauxCore,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { StreamEvent } from "@learning-harness/contract";
import { faux } from "@learning-harness/models";
import {
  askArgs,
  historical,
  id,
  labsDirectory,
  promptsDirectory,
  startSessions,
} from "./support.ts";

async function nextEvent(
  source: AsyncIterator<StreamEvent>
): Promise<StreamEvent> {
  const next = await source.next();
  assert.ok(!next.done, "Stream must not end before its next event.");
  return next.value;
}

function* nextEvents(source: AsyncIterator<StreamEvent>) {
  for (;;) {
    yield source.next();
  }
}

async function collect(source: AsyncIterator<StreamEvent>) {
  const events: StreamEvent[] = [];
  for await (const next of nextEvents(source)) {
    assert.equal(next.done, false);
    assert.ok(next.value);
    events.push(next.value);
    if (next.value.type === "agent_end") {
      return events;
    }
  }
  throw new Error("No turn end received.");
}

function completions(events: readonly StreamEvent[]) {
  const starts = events.filter((event) => event.type === "tool_call_start");
  assert.ok(starts.length > 0);
  for (const start of starts) {
    const ends = events.filter(
      (event) =>
        event.type === "tool_call_end" && event.occurrence === start.occurrence
    );
    assert.equal(ends.length, 1, `Exactly one completion for ${start.name}`);
    const [end] = ends;
    assert.ok(end?.type === "tool_call_end");
    assert.equal(end.turnId, start.turnId);
    assert.ok(events.indexOf(end) > events.indexOf(start));
    assert.deepEqual(Object.keys(end).sort(), [
      "failed",
      "messageId",
      "occurrence",
      "turnId",
      "type",
    ]);
  }
  for (const delivery of events) {
    if (
      delivery.type !== "message_end" ||
      delivery.item.kind !== "source-read"
    ) {
      continue;
    }
    const end = events.find(
      (event) =>
        event.type === "tool_call_end" && event.messageId === delivery.item.id
    );
    assert.ok(
      end && events.indexOf(end) < events.indexOf(delivery),
      "Exact completion precedes its visible delivery."
    );
  }
  return events.filter((event) => event.type === "tool_call_end");
}

for (const reason of ["aborted", "error"] as const) {
  test(`a call started during an assistant stream completes after ${reason}, without a saved tool result`, {
    timeout: 10_000,
  }, async (t) => {
    const labs = await labsDirectory(t);
    const core = createFauxCore({
      tokenSize: { max: 1, min: 1 },
      tokensPerSecond: 100,
    });
    core.setResponses([
      fauxAssistantMessage(
        fauxToolCall("web_search", { query: "Streaming call" }),
        { stopReason: reason === "error" ? "error" : "toolUse" }
      ),
    ]);
    const sessions = await startSessions({
      labsDirectory: labs,
      models: {
        ...faux([]).runtime,
        model: core.getModel(),
        stream: core.stream,
      },
      promptsDirectory,
    });
    t.after(() => sessions.close());
    const session = await historical(
      sessions,
      labs,
      `stream-completion-${reason}`
    );
    const feed = await session.watch();
    t.after(() => feed.close());
    const iterator = feed.events[Symbol.asyncIterator]();
    assert.equal((await nextEvent(iterator)).type, "snapshot");
    assert.equal((await nextEvent(iterator)).type, "agent_end");
    await session.submit({
      action: { kind: "message", text: "Find a page." },
      id: id("goal"),
    });
    const initial: StreamEvent[] = [];
    for await (const next of nextEvents(iterator)) {
      assert.equal(next.done, false);
      assert.ok(next.value);
      const event = next.value;
      initial.push(event);
      if (event.type === "tool_call_start") {
        break;
      }
    }
    if (reason === "aborted") {
      await session.abort();
    }
    const events = [...initial, ...(await collect(iterator))];
    const ends = completions(events);
    assert.equal(ends.length, 1);
    assert.equal(ends[0]?.failed, true);
    const { record } = session.view();
    const assistant = record.entries.find(
      (entry) => entry.kind === "assistant"
    );
    assert.ok(assistant?.kind === "assistant");
    assert.equal(assistant.message.stopReason, reason);
    assert.equal(
      ends[0]?.messageId,
      assistant.id,
      "without a result the saved failed assistant identifies completion"
    );
    assert.equal(
      record.entries.some((entry) => entry.kind === "tool"),
      false
    );
    const reconnect = await session.watch();
    const reopened = reconnect.events[Symbol.asyncIterator]();
    assert.equal((await nextEvent(reopened)).type, "snapshot");
    assert.equal((await nextEvent(reopened)).type, "agent_end");
    reconnect.close();
  });
}

test("reconnect replays outstanding starts but not calls already completed", {
  timeout: 10_000,
}, async (t) => {
  const labs = await labsDirectory(t);
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const scripted = faux([
    fauxAssistantMessage(
      [
        fauxToolCall("web_fetch", { url: "https://public.test/completed" }),
        fauxToolCall("web_fetch", { url: "https://public.test/pending" }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    web: {
      fetch: async (url) => {
        if (url.endsWith("/pending")) {
          reached.resolve();
          await release.promise;
          throw new Error("private failure");
        }
        return { markdown: "Fixture", title: "Fixture", url };
      },
      search: async () => [],
    },
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "partial-reconnect");
  await session.submit({
    action: { kind: "message", text: "Read sources." },
    id: id("goal"),
  });
  await reached.promise;
  const feed = await session.watch();
  const iterator = feed.events[Symbol.asyncIterator]();
  const first = await nextEvent(iterator);
  assert.ok(first?.type === "snapshot");
  assert.equal(
    first.snapshot.history.filter((item) => item.kind === "source-read").length,
    1
  );
  assert.equal((await iterator.next()).value?.type, "agent_start");
  const replayed = await nextEvent(iterator);
  assert.ok(replayed?.type === "tool_call_start");
  assert.equal(JSON.parse(replayed.occurrence)[1], 1);
  release.resolve();
  const events = [replayed, ...(await collect(iterator))];
  const ends = completions(events);
  assert.equal(ends[0]?.failed, true);
  const completedOccurrence = JSON.stringify([
    JSON.parse(replayed.occurrence)[0],
    0,
  ]);
  assert.equal(
    events.some(
      (event) =>
        (event.type === "tool_call_start" || event.type === "tool_call_end") &&
        event.occurrence === completedOccurrence
    ),
    false
  );
  feed.close();
});

for (const abort of [false, true]) {
  test(`every start finishes once in a mixed batch, including failed and aborted calls: ${abort}`, {
    timeout: 10_000,
  }, async (t) => {
    const labs = await labsDirectory(t);
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const scripted = faux([
      fauxAssistantMessage(
        [
          fauxToolCall("web_fetch", { url: "https://public.test/fail" }),
          fauxToolCall("web_fetch", { url: "https://public.test/ok" }),
          fauxToolCall("web_search", { query: "fixture" }),
          fauxToolCall("read", { path: "/missing.md" }),
        ],
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
        stopReason: "toolUse",
      }),
    ]);
    const sessions = await startSessions({
      labsDirectory: labs,
      models: scripted.runtime,
      promptsDirectory,
      web: {
        fetch: async (url, signal) => {
          if (url.endsWith("/fail")) {
            reached.resolve();
            if (abort) {
              await new Promise<void>((resolve) =>
                signal?.addEventListener("abort", () => resolve(), {
                  once: true,
                })
              );
              throw new Error("private abort failure");
            }
            await release.promise;
            throw new Error("private fetch failure");
          }
          return { markdown: "Private page output", title: "Fixture", url };
        },
        search: async () => [],
      },
    });
    t.after(() => sessions.close());
    const session = await historical(sessions, labs, `completion-${abort}`);
    const feed = await session.watch();
    const iterator = feed.events[Symbol.asyncIterator]();
    assert.equal((await iterator.next()).value?.type, "snapshot");
    assert.equal((await iterator.next()).value?.type, "agent_end");
    await session.submit({
      action: { kind: "message", text: "Find sources." },
      id: id("goal"),
    });
    await reached.promise;
    // A second subscriber takes an atomic snapshot while calls are outstanding.
    const reconnect = await session.watch();
    if (abort) {
      await session.abort();
    } else {
      release.resolve();
    }
    const events = await collect(iterator);
    const ends = completions(events);
    assert.equal(ends[0]?.failed, true);
    if (!abort) {
      assert.equal(ends[1]?.failed, false);
      assert.equal(ends[2]?.failed, false);
      assert.equal(ends[3]?.failed, true);
    }
    const replay = await collect(reconnect.events[Symbol.asyncIterator]());
    assert.equal(replay[0]?.type, "snapshot");
    assert.equal(completions(replay).length, ends.length);
    // Completion metadata must never expose either successful output or error text.
    assert.equal(JSON.stringify(ends).includes("Private page output"), false);
    assert.equal(JSON.stringify(ends).includes("private"), false);
    feed.close();
    reconnect.close();
  });
}
