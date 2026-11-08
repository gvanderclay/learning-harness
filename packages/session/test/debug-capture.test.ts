import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { normalizeContext } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { Sessions } from "../src/index.ts";
import { doneArgs, labsDirectory, promptsDirectory, send } from "./support.ts";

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
  const sessions = await Sessions.start({
    debugCaptureDirectory: root,
    labsDirectory: labs,
    models,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "capture",
    mechanics: "choice",
  });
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
  const sessions = await Sessions.start({
    labsDirectory: await labsDirectory(t),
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
  const session = await sessions.createLearning({
    createId: "off",
    mechanics: "choice",
  });
  await send(session, "start", { kind: "message", text: "Explain caches" });
  assert.deepEqual(await readdir(root), []);
});

const outsideCourse = /outside the course/u;

test("debug captures cannot be configured inside the course directory", async (t) => {
  const labs = await labsDirectory(t);
  await assert.rejects(
    Sessions.start({
      debugCaptureDirectory: join(labs, "debug"),
      labsDirectory: labs,
      models: faux([]).runtime,
      promptsDirectory,
    }),
    outsideCourse
  );
});
