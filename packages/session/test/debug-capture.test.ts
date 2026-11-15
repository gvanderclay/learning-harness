import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { normalizeContext } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { debugCapture, faux } from "@learning-harness/models";
import {
  doneArgs,
  historical,
  labsDirectory,
  promptsDirectory,
  send,
  startSessions,
} from "./support.ts";

test("session wires capture hooks for prober and teacher, with saved turn correlation", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-session-debug-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const labs = await labsDirectory(t);
  const models = faux([
    async (context, options, _state, model) => {
      await options?.onPayload?.(
        { input: context.messages, instructions: "probe" },
        model
      );
      await options?.onProviderStreamEvent?.({ type: "probe-event" }, model);
      return fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), {
        stopReason: "toolUse",
      });
    },
    fauxAssistantMessage("Your starting point is saved."),
    async (context, options, _state, model) => {
      await options?.onPayload?.(
        { input: context.messages, instructions: "teacher" },
        model
      );
      await options?.onProviderStreamEvent?.({ type: "teacher-event" }, model);
      return fauxAssistantMessage("This session has been paused.");
    },
  ]).runtime;
  const sessions = await startSessions({
    debugCaptureDirectory: root,
    labsDirectory: labs,
    models,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "capture", "choice");
  await send(session, "start", { kind: "message", text: "Explain caches" });
  // Automatic teacher wake settles in the same watched lifecycle.
  await session.abort();
  const requests = (
    await readFile(join(root, session.id, "requests.jsonl"), "utf8")
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.deepEqual(
    requests.map((line) => line.ctx),
    ["prober", "teacher"]
  );
  const turns = session
    .view()
    .record.entries.filter((entry) => entry.kind === "assistant")
    .flatMap((entry) =>
      entry.message.content.some(
        (block) =>
          block.type === "toolCall" ||
          (block.type === "text" &&
            block.text === "This session has been paused.")
      )
        ? [entry.turn]
        : []
    );
  assert.deepEqual(
    requests.map((line) => line.turn),
    turns
  );
  const events = await readFile(join(root, session.id, "events.jsonl"), "utf8");
  assert.ok(events.includes("run start"));
  assert.ok(events.includes("run end"));
});

test("ordinary faux provider does not invoke either hook; disabled sessions create no captures", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-disabled-debug-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  let called = false;
  const models = faux([fauxAssistantMessage("Hi")]).runtime;
  const stream = await models.stream(
    models.model,
    normalizeContext({ messages: [] }),
    {
      onPayload: () => {
        called = true;
      },
      onProviderStreamEvent: () => {
        called = true;
      },
    }
  );
  await stream.result();
  assert.equal(called, false);
  const labs = await labsDirectory(t);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: faux([
      (_context, options) => {
        assert.equal(options?.onPayload, undefined);
        assert.equal(options?.onProviderStreamEvent, undefined);
        return fauxAssistantMessage("Hi");
      },
    ]).runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "off", "choice");
  await send(session, "start", { kind: "message", text: "Explain caches" });
  assert.deepEqual(await readdir(root), []);
});

const outsideCourse = /outside the course/u;

test("debug captures cannot be configured inside the course directory", async (t) => {
  const labs = await labsDirectory(t);
  await assert.rejects(
    startSessions({
      debugCaptureDirectory: join(labs, "debug"),
      labsDirectory: labs,
      models: faux([]).runtime,
      promptsDirectory,
    }),
    outsideCourse
  );
});

/** Missing files read as empty so a missing sidecar fails on an assertion, not on ENOENT. */
function text(path: string): Promise<string> {
  return readFile(path, "utf8").catch(() => "");
}

async function lines(path: string) {
  const body = (await text(path)).trim();
  return body === "" ? [] : body.split("\n").map((line) => JSON.parse(line));
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

test("a captured request writes one prefix row of section sizes and hashes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-prefix-row-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const system = "You are a careful tutor.";
  const messages = [
    { content: system, role: "system" },
    { content: "Explain caches", role: "user" },
    { content: "Caches keep copies.", role: "assistant" },
  ];
  const tools = [
    { name: "probe", parameters: { properties: {}, type: "object" } },
  ];
  const payload = { input: messages, instructions: system, tools };
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      await options?.onPayload?.(payload, model);
      return fauxAssistantMessage("done");
    },
  ]);
  const capture = debugCapture(root, "session");
  assert.ok(capture);
  const run = capture.run({
    ctx: "prober",
    toolCall: "call-1",
    turn: "turn:1",
  });
  const stream = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] })
  );
  await stream.result();
  const [row] = await lines(join(root, "session", "prefix.jsonl"));
  assert.ok(row);
  assert.equal(typeof row.t, "number");
  assert.equal(row.ctx, "prober");
  assert.equal(row.session, "session");
  assert.equal(row.turn, "turn:1");
  assert.equal(row.toolCall, "call-1");
  assert.equal(row.provider, runtime.model.provider);
  assert.equal(row.model, runtime.model.id);
  assert.deepEqual(row.system, {
    bytes: Buffer.byteLength(system),
    sha: sha256(system),
  });
  assert.equal(row.messages.length, messages.length);
  assert.deepEqual(
    row.messages,
    messages.map((message) => {
      const item = JSON.stringify(message);
      return [Buffer.byteLength(item), sha256(item).slice(0, 16)];
    })
  );
  assert.deepEqual(row.tools, {
    bytes: Buffer.byteLength(JSON.stringify(tools)),
    sha: sha256(JSON.stringify(tools)),
  });
  const [request] = await lines(join(root, "session", "requests.jsonl"));
  assert.ok(request);
  assert.equal(row.request, request.request, "same request identity");
});

test("prefix rows keep being written after the request cap drops full rows", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-prefix-cap-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const capture = debugCapture(root, "session", 2048);
  assert.ok(capture);
  const run = capture.run({ ctx: "prober", turn: "turn:1" });
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      await options?.onPayload?.({ instructions: "x".repeat(4000) }, model);
      return fauxAssistantMessage("done");
    },
    async (_context, options, _state, model) => {
      await options?.onPayload?.({ instructions: "y".repeat(4000) }, model);
      return fauxAssistantMessage("done");
    },
  ]);
  const first = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] })
  );
  await first.result();
  const second = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] })
  );
  await second.result();
  const requests = await lines(join(root, "session", "requests.jsonl"));
  assert.equal(
    requests.filter((row) => row.payload).length,
    0,
    "the cap dropped every full request row"
  );
  assert.equal(
    requests.filter((row) => row.note === "capture truncated").length,
    1
  );
  const prefixes = await lines(join(root, "session", "prefix.jsonl"));
  assert.equal(prefixes.length, 2);
  assert.equal(new Set(prefixes.map((row) => row.request)).size, 2);
  assert.equal(new Set(prefixes.map((row) => row.system.sha)).size, 2);
});

test("prefix rows carry no request text", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-prefix-private-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const system = "SYSTEM-SENTINEL-8f14e45fceea167a";
  const message = "MESSAGE-SENTINEL-c9f0f895fb98ab91";
  const payload = {
    input: [
      { content: system, role: "system" },
      { content: message, role: "user" },
    ],
    instructions: system,
  };
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      await options?.onPayload?.(payload, model);
      return fauxAssistantMessage("done");
    },
  ]);
  const capture = debugCapture(root, "session");
  assert.ok(capture);
  const run = capture.run({ ctx: "prober", turn: "turn:1" });
  const stream = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] })
  );
  await stream.result();
  const full = await text(join(root, "session", "requests.jsonl"));
  assert.ok(full.includes(system), "the full capture holds the system text");
  assert.ok(full.includes(message), "the full capture holds the message text");
  const prefix = await text(join(root, "session", "prefix.jsonl"));
  assert.ok(prefix.length > 0, "prefix.jsonl should exist");
  assert.ok(!prefix.includes(system));
  assert.ok(!prefix.includes(message));
  assert.ok(!prefix.includes("SENTINEL"));
});

test("a payload with empty sections still writes a prefix row without throwing", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-prefix-empty-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      assert.equal(await options?.onPayload?.({ input: [] }, model), undefined);
      return fauxAssistantMessage("done");
    },
  ]);
  const capture = debugCapture(root, "session");
  assert.ok(capture);
  const run = capture.run({ ctx: "prober", turn: "turn:1" });
  const stream = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] })
  );
  assert.equal((await stream.result()).stopReason, "stop");
  const [row] = await lines(join(root, "session", "prefix.jsonl"));
  assert.ok(row);
  assert.deepEqual(row.system, { bytes: 0, sha: sha256("") });
  assert.deepEqual(row.messages, []);
  assert.deepEqual(row.tools, { bytes: 2, sha: sha256("[]") });
  assert.equal(Object.hasOwn(row, "toolCall"), false);
});
