import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  CredentialFileStore,
  type ModelRuntime,
  ModelSettings,
} from "@learning-harness/models";
import { debugSession } from "../src/debug-timeline.ts";
import {
  historical,
  labsDirectory,
  promptsDirectory,
  send,
  startSessions,
} from "./support.ts";

test("native Mistral adapter keeps stored-key auth, thinking, saved identities and debug timeline provider-safe", async (t) => {
  await mkdir(".scratch/tmp", { recursive: true });
  const root = await mkdtemp(".scratch/tmp/mistral-adapter-");
  t.after(() => rm(root, { force: true, recursive: true }));
  const captures = join(root, "captures");
  const credentials = new CredentialFileStore(join(root, "credentials.json"));
  const settings = new ModelSettings(join(root, "models.json"), credentials, {
    inspectClaude: () =>
      Promise.resolve({
        minimumVersion: "2.1.259",
        state: "not-found",
        version: null,
      }),
  });
  const secret = "synthetic-mistral-private-key";
  const state = await settings.setMistralKey(secret);
  const model = state.models.find(
    (candidate) =>
      candidate.provider === "mistral" && candidate.thinking.includes("high")
  );
  assert.ok(model);
  await settings.save({
    tutor: { id: model.id, provider: model.provider, thinking: "high" },
  });
  const { tutor } = await settings.resolve();
  let requests = 0;
  const runtime: ModelRuntime = {
    ...tutor,
    stream: (current, context, options) =>
      tutor.stream(current, context, {
        ...options,
        fetch: (_url, init) => {
          requests += 1;
          assert.equal(
            new Headers(init?.headers).get("authorization"),
            `Bearer ${secret}`
          );
          const body = JSON.parse(String(init?.body));
          assert.equal(body.reasoning_effort, "high");
          assert.equal(body.max_tokens, tutor.model.maxTokens);
          assert.equal(Array.isArray(body.messages), true);
          const chunks = [
            {
              choices: [
                {
                  delta: {
                    content: "A synthetic Mistral reply.",
                    role: "assistant",
                  },
                  finish_reason: null,
                  index: 0,
                },
              ],
              id: "mistral-synthetic-response",
            },
            {
              choices: [{ delta: {}, finish_reason: "stop", index: 0 }],
              id: "mistral-synthetic-response",
              usage: {
                completion_tokens: 6,
                prompt_tokens: 12,
                total_tokens: 18,
              },
            },
          ];
          return Promise.resolve(
            new Response(
              `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
              { headers: { "content-type": "text/event-stream" } }
            )
          );
        },
        maxRetries: 0,
      }),
  };
  const labs = await labsDirectory(t);
  const sessions = await startSessions({
    debugCaptureDirectory: captures,
    labsDirectory: labs,
    models: runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "mistral-adapter", "choice");
  await send(session, "hello", { kind: "message", text: "Hello" });
  assert.equal(requests, 1);
  const assistant = session
    .view()
    .record.entries.find((entry) => entry.kind === "assistant");
  assert.ok(assistant?.kind === "assistant");
  assert.equal(assistant.message.provider, "mistral");
  assert.equal(assistant.message.model, model.id);
  assert.equal(assistant.message.thinkingLevel, "high");
  assert.equal(assistant.message.responseId, "mistral-synthetic-response");
  assert.equal(assistant.message.stopReason, "stop");
  const timeline = await debugSession({
    capturesDirectory: captures,
    learningDirectory: join(labs, "../learning"),
    target: session.id,
  });
  assert.equal(timeline.includes("## Cache and prefix summary"), true);
  assert.equal(timeline.includes(`mistral/${model.id}`), true);
  assert.equal(timeline.includes("A synthetic Mistral reply."), true);
  assert.equal(timeline.includes(secret), false);
  const captured = await readFile(
    join(captures, session.id, "requests.jsonl"),
    "utf8"
  );
  assert.equal(captured.includes(secret), false);
  assert.equal(captured.includes('"provider":"mistral"'), true);
});
