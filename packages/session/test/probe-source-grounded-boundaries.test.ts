import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { questionFromCall } from "@learning-harness/questions";
import {
  savedGaps,
  savedPreparations,
  type TranscriptEntry,
} from "@learning-harness/record";
import { groundedProbeResponse } from "./helpers/grounded-probe.ts";
import {
  gapIdFrom,
  guide,
  handleFrom,
  learnerHandleFrom,
  probeSession,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import { send } from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const goal = "I want to understand single-flight caching.";
const stem =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const options = [
  { label: "One", value: "one" },
  { label: "Many", value: "many" },
];
const explanation =
  "All concurrent misses reach the database without coordination.";
const ACCEPTED_TEXT = /accepted/u;
const GAP_RECORDED_TEXT = /Gap \S+ recorded/u;

function contentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return (content as readonly { text?: string; type: string }[])
    .flatMap((block) =>
      block.type === "text" && block.text ? [block.text] : []
    )
    .join("\n");
}

type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;

function isProbePrepare(entry: TranscriptEntry): entry is ToolEntry {
  return entry.kind === "tool" && entry.message.toolName === "probe_prepare";
}

function declarations(context: Context): string[] {
  const [system] = context.messages;
  const tools =
    context.tools ??
    (system?.role === "system" ? (system.toolsAdded ?? []) : []);
  return tools.map((tool) => tool.name);
}

function readStep(path: string) {
  return fauxAssistantMessage(
    fauxToolCall("read", { path }, { id: "read" }),
    toolUse
  );
}

function commitStep(id: string) {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_prepare",
        {
          action: "commit",
          brief: {
            anchors: [learnerHandleFrom(context)],
            coverage: { gaps: [], notes: [], supported: [id] },
            criteria: [
              {
                ability: "Explain the stampede guard",
                evidence: [
                  {
                    end: guide.indexOf(";"),
                    handle: handleFrom(context),
                    start: 0,
                  },
                ],
                expectation: "Names the shared read.",
                id,
                mode: "sourced",
              },
            ],
            goal: "Understand single-flight caching.",
          },
          predecessor: null,
          targetRevision: targetRevisionFrom(context),
        } as never,
        { id: "prepare" }
      ),
      toolUse
    );
}

function gapStep(count: number) {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_prepare",
        {
          action: "report_gap",
          criterionIds: Array.from({ length: count }, () => "wick"),
          note: "Synthetic uncovered storage scope.",
          priorAnchors: [handleFrom(context)],
          scope: "Uncovered storage scope",
          targetRevision: targetRevisionFrom(context),
        } as never,
        { id: "gap" }
      ),
      toolUse
    );
}

function gapChoiceStep() {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_source_gap",
        {
          gapId: gapIdFrom(context),
          targetRevision: targetRevisionFrom(context),
        },
        { id: "choice" }
      ),
      toolUse
    );
}

test("R2-B10: an over-bound criterion id is refused recoverably, then a 64-character id is durable readiness after reopen", async (t) => {
  const source = await sourceFolder(t);
  const path = join(source, "guide.md");
  const longId = "c".repeat(65);
  const boundedId = "c".repeat(64);
  let reopenedTools: string[] = [];
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      commitStep(longId),
      commitStep(boundedId),
      (context: Context) => {
        reopenedTools = declarations(context);
        return fauxAssistantMessage("Brief accepted.");
      },
      // A tool-less reply right after a tool result stalls the probe, so the run nudges once
      // (stall.ts); this second reply ends it.
      fauxAssistantMessage("The brief is ready for a first question."),
      (context: Context) => {
        reopenedTools = declarations(context);
        return fauxAssistantMessage("Nothing else to prepare.");
      },
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: goal });
  const { entries } = started.session.view().record;
  const results = entries.filter(isProbePrepare);
  assert.equal(results.length, 2, "both bounded-limit attempts must run");
  const [refused, accepted] = results;
  assert.ok(refused);
  assert.equal(refused.message.isError, true);
  assert.doesNotMatch(
    contentText(refused.message.content),
    ACCEPTED_TEXT,
    "an over-bound brief must not be acknowledged as accepted"
  );
  assert.ok(accepted);
  assert.equal(accepted.message.isError, false);
  assert.match(contentText(accepted.message.content), ACCEPTED_TEXT);
  const saved = savedPreparations(entries);
  assert.equal(saved.length, 1);
  assert.equal(saved[0]?.criteria[0]?.id, boundedId);
  assert.ok(reopenedTools.includes("probe_question_check"));
  assert.ok(reopenedTools.includes("probe"));

  const first = await started.sessions.open(started.session.id);
  const second = await started.sessions.open(started.session.id);
  assert.equal(savedPreparations(first.view().record.entries).length, 1);
  assert.equal(savedPreparations(second.view().record.entries).length, 1);
  assert.equal(
    started.scripted.remainingResponses(),
    1,
    "opening a saved record performs no model work"
  );
  reopenedTools = [];
  await send(second, "after-reopen", {
    kind: "message",
    text: "Check whether the brief is ready.",
  });
  assert.ok(reopenedTools.includes("probe_question_check"));
  assert.equal(started.scripted.remainingResponses(), 0);
});

test("R2-B10: nine gap criterion ids are refused while eight stay usable in one run", async (t) => {
  const source = await sourceFolder(t);
  const path = join(source, "guide.md");
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      commitStep("wick"),
      gapStep(9),
      gapStep(8),
      gapChoiceStep(),
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: goal });
  const view = started.session.view().record;
  const results = view.entries.filter(isProbePrepare);
  assert.equal(results.length, 3, "commit plus two gap attempts");
  const [refused, accepted] = results.slice(1);
  assert.ok(refused);
  assert.equal(refused.message.isError, true);
  assert.doesNotMatch(
    contentText(refused.message.content),
    GAP_RECORDED_TEXT,
    "a refused gap must not announce a usable id"
  );
  assert.ok(accepted);
  assert.equal(accepted.message.isError, false);
  const gaps = savedGaps(view.entries);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0]?.criterionIds.length, 8);
  const open = view.questions.filter((item) => item.kind === "pending");
  assert.equal(open.length, 1);
  assert.equal(open[0]?.entry.face.kind, "ask");

  const first = await started.sessions.open(started.session.id);
  const second = await started.sessions.open(started.session.id);
  assert.equal(savedGaps(first.view().record.entries).length, 1);
  assert.equal(savedGaps(second.view().record.entries).length, 1);
  assert.equal(started.scripted.remainingResponses(), 0);
});

for (const mechanics of ["choice", "recall"] as const) {
  test(`R2-B13: a saved ${mechanics} card equals questionFromCall at its actual occurrence`, async (t) => {
    const source = await sourceFolder(t);
    const response = groundedProbeResponse({
      ability: "Explain the stampede guard",
      assessment: {
        strands: [
          { assessment: "Explains the guard.", strand: "Single flight" },
        ],
      },
      expectation: "Names the shared read.",
      goal: "Understand single-flight caching.",
      guidance: { file: "guide.md", kind: "file", quote: guide.trim() },
      questions: [
        {
          correctAnswer: mechanics === "choice" ? "many" : "One shared read.",
          explanation,
          options,
          stem,
        },
      ],
    });
    const started = await probeSession(t, {
      mechanics,
      responses: Array.from({ length: 6 }, () => response),
      sources: source,
    });
    await send(started.session, "goal", { kind: "message", text: goal });
    const view = started.session.view().record;
    const state = view.questions.find((item) => item.kind === "pending");
    assert.ok(state, "the exact checked question must open one card");
    const question = state.entry;
    const owner = view.entries.find(
      (entry) =>
        entry.kind === "assistant" && entry.id === question.source.assistantId
    );
    assert.ok(owner?.kind === "assistant");
    assert.ok(owner.message.timestamp > 0);
    assert.equal(question.askedAt, owner.message.timestamp);
    const call = owner.message.content.filter(
      (block) => block.type === "toolCall"
    )[question.source.ordinal];
    assert.ok(call);
    const built = questionFromCall(
      call,
      question.source,
      owner.message.timestamp
    );
    assert.equal(built.kind, "valid");
    assert.deepEqual(question, built.entry);
    assert.equal(started.scripted.remainingResponses(), 0);

    const first = await started.sessions.open(started.session.id);
    const second = await started.sessions.open(started.session.id);
    assert.deepEqual(
      second.view().record.questions,
      first.view().record.questions
    );
    const reopened = second
      .view()
      .record.questions.find((item) => item.kind === "pending");
    assert.ok(reopened);
    assert.equal(reopened.entry.askedAt, owner.message.timestamp);
    assert.equal(started.scripted.remainingResponses(), 0);
  });
}
