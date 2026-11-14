import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  faux,
  ModelSettingsError,
  type TaskRuntimes,
} from "@learning-harness/models";
import { groundedProbeResponse } from "./helpers/grounded-probe.ts";
import {
  doneArgs,
  historical,
  id,
  labsDirectory,
  promptsDirectory,
  send,
  settled,
  startSessions,
} from "./support.ts";

test("each run snapshots task runtimes once, and all open sessions see later choices only on their next run", async (t) => {
  const labs = await labsDirectory(t);
  let resolutions = 0;
  const second = faux([
    fauxAssistantMessage("Second model answers."),
    fauxAssistantMessage("Second model in another session."),
  ]);
  const first = faux([
    () => {
      current = second.runtime;
      return fauxAssistantMessage(fauxToolCall("ls", { path: "." }), {
        stopReason: "toolUse",
      });
    },
    fauxAssistantMessage(
      fauxToolCall("ask_user_question", { question: "Continue?" }),
      { stopReason: "toolUse" }
    ),
  ]);
  let current = first.runtime;
  const sessions = await startSessions({
    labsDirectory: labs,
    models: () => {
      resolutions += 1;
      const tutor = current;
      return Promise.resolve({ checker: tutor, reading: tutor, tutor });
    },
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "snapshot-first", "choice");
  const other = await historical(sessions, labs, "snapshot-other", "choice");
  assert.equal(resolutions, 0, "opening does not resolve or start a model");
  await send(session, "first", { kind: "message", text: "Start" });
  assert.equal(resolutions, 1);
  assert.equal(first.remainingResponses(), 0);
  assert.equal(
    second.remainingResponses(),
    2,
    "mid-run changes do not change later requests"
  );
  const pending = session
    .view()
    .record.questions.find((q) => q.kind === "pending");
  assert.ok(pending?.kind === "pending");
  await send(session, "skip", {
    answer: { kind: "skip" },
    kind: "answer",
    question: pending.entry.id,
  });
  assert.equal(resolutions, 2);
  await send(other, "other", { kind: "message", text: "Start elsewhere" });
  assert.equal(resolutions, 3);
  assert.equal(second.remainingResponses(), 0);
});

test("missing credentials fail through saved failed-run recovery with a safe Settings message", async (t) => {
  const labs = await labsDirectory(t);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: (): Promise<TaskRuntimes> =>
      Promise.reject(
        new ModelSettingsError(
          "Mistral credentials are unavailable. Open Models in Settings."
        )
      ),
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(
    sessions,
    labs,
    "missing-credentials",
    "choice"
  );
  await session.submit({
    action: { kind: "message", text: "Keep my input" },
    id: id("missing"),
  });
  const events = await settled(session);
  assert.equal(session.view().recovery.kind, "reply-failed");
  assert.ok(
    session
      .view()
      .record.entries.some(
        (entry) =>
          entry.kind === "user" && entry.message.content === "Keep my input"
      )
  );
  assert.ok(
    events.some(
      (event) =>
        event.type === "error" &&
        event.message.includes("Mistral") &&
        event.message.includes("Settings")
    )
  );
});

test("the checker and structural repair use the checker task, not the foreground tutor", async (t) => {
  const labs = await labsDirectory(t);
  const response = groundedProbeResponse({
    ability: "Explain waiting",
    assessment: doneArgs.assessment,
    expectation: "Later callers wait",
    goal: "Understand shared work",
    guidance: { kind: "learner" },
    questions: [
      {
        correctAnswer: "wait",
        explanation: "They wait for the shared result.",
        options: [
          { label: "Wait", value: "wait" },
          { label: "Duplicate", value: "dup" },
        ],
        stem: "What do later callers do?",
      },
    ],
  });
  const tutor = faux(Array.from({ length: 8 }, () => response));
  const checker = faux([fauxAssistantMessage("not valid JSON"), response]);
  const checkerRuntime = {
    ...checker.runtime,
    model: { ...checker.runtime.model, id: "separate-checker" },
    thinking: "off" as const,
  };
  const sessions = await startSessions({
    labsDirectory: labs,
    models: () =>
      Promise.resolve({
        checker: checkerRuntime,
        reading: tutor.runtime,
        tutor: tutor.runtime,
      }),
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "separate-check",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "Later callers wait for shared work.",
  });
  assert.equal(
    checker.remainingResponses(),
    0,
    "original check and structural repair both ran"
  );
  const result = session
    .view()
    .record.entries.find(
      (entry) =>
        entry.kind === "tool" &&
        entry.message.toolName === "probe_question_check"
    );
  assert.ok(result?.kind === "tool");
  const details = result.message.details as {
    model: { id: string };
    calls: unknown[];
  };
  assert.equal(details.model.id, "separate-checker");
  assert.equal(details.calls.length, 2);
  assert.equal(
    session.view().record.questions.some((q) => q.kind === "pending"),
    true
  );
});

test("figure capability guard and saved effective identity use the reading task", async (t) => {
  const labs = await labsDirectory(t);
  const tutor = faux([
    fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Ready to plan."),
    fauxAssistantMessage(
      fauxToolCall("visual", { brief: "Show a labelled axis" }),
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(
      fauxToolCall("ask_user_question", { question: "Continue?" }),
      { stopReason: "toolUse" }
    ),
  ]);
  const reading = faux([]);
  const readingRuntime = {
    ...reading.runtime,
    model: {
      ...reading.runtime.model,
      id: "text-only-reading",
      input: ["text"] as "text"[],
    },
  };
  const tutorRuntime = {
    ...tutor.runtime,
    model: {
      ...tutor.runtime.model,
      input: ["text", "image"] as ("text" | "image")[],
    },
  };
  const sessions = await startSessions({
    labsDirectory: labs,
    models: () =>
      Promise.resolve({
        checker: tutorRuntime,
        reading: readingRuntime,
        tutor: tutorRuntime,
      }),
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "reading-guard", "choice");
  await send(session, "goal", { kind: "message", text: "Draw an axis" });
  assert.equal(tutor.remainingResponses(), 0);
  const result = session
    .view()
    .record.entries.find(
      (entry) => entry.kind === "tool" && entry.message.toolName === "visual"
    );
  assert.ok(result?.kind === "tool");
  const details = result.message.details as {
    ok: boolean;
    visual: { model: { id: string }; calls: unknown[] };
  };
  assert.equal(details.ok, false);
  assert.equal(details.visual.model.id, "text-only-reading");
  assert.equal(details.visual.calls.length, 0);
});
