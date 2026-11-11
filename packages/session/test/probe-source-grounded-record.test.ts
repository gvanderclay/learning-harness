import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  consentFor,
  decodeFile,
  repair,
  savedPreparations,
  savedReceipts,
} from "@learning-harness/record";
import {
  briefIdFrom,
  gapIdFrom,
  handleFrom,
  learnerHandleFrom,
  probeSession,
  receiptFrom,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import { pending, send, sessionFile } from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const goal =
  "A shared in-flight operation lets later callers wait for one result.";
const scope = "shared work without source support";
const candidate = {
  correctAnswer: "wait",
  explanation: "Later callers wait for the shared result.",
  options: [
    { label: "Wait", value: "wait" },
    { label: "Duplicate", value: "dup" },
  ],
  question: "What do later callers do?",
};

function readStep(path: string, id: string) {
  return fauxAssistantMessage(fauxToolCall("read", { path }, { id }), toolUse);
}

function reportGapStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_prepare",
      {
        action: "report_gap",
        priorAnchors: [handleFrom(context)],
        scope,
        targetRevision: 1,
      },
      { id: "report" }
    ),
    toolUse
  );
}

function sourceGapStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_source_gap",
      { gapId: gapIdFrom(context), targetRevision: 1 },
      { id: "same" }
    ),
    toolUse
  );
}

function prepareUnsourcedStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_prepare",
      {
        action: "commit",
        brief: {
          anchors: [learnerHandleFrom(context)],
          coverage: {},
          criteria: [
            {
              ability: "Explain shared work",
              consentScope: scope,
              evidence: [],
              expectation: "Names waiting",
              id: "c1",
              mode: "consented-unsourced",
            },
          ],
          goal,
        },
        predecessor: null,
        targetRevision: targetRevisionFrom(context),
      },
      { id: "same" }
    ),
    toolUse
  );
}

function askStep() {
  return fauxAssistantMessage(
    fauxToolCall(
      "ask_user_question",
      {
        options: [{ label: "One" }, { label: "Two" }],
        question: "Which shared-work scope?",
      },
      { id: "same" }
    ),
    toolUse
  );
}

function checkUnsourcedStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_question_check",
      {
        briefId: briefIdFrom(context),
        criterionId: "c1",
        targetRevision: targetRevisionFrom(context),
        tool: "probe",
        ...candidate,
      },
      { id: "same" }
    ),
    toolUse
  );
}

function cardStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe",
      { ...candidate, supportReceipt: receiptFrom(context) },
      { id: "same" }
    ),
    toolUse
  );
}

const MISMATCH = /inconsistent|never ran/u;
const accepted = fauxAssistantMessage(
  JSON.stringify({
    reason: "Valid general practice for the saved scope.",
    support: [],
    verdict: "accept",
  })
);

test("B1: consent follows the saved gap question occurrence across reused raw call ids and reload", async (t) => {
  const source = await sourceFolder(t);
  const started = await probeSession(t, {
    responses: [
      readStep(`${source}/guide.md`, "seed"),
      reportGapStep,
      sourceGapStep,
      readStep(`${source}/guide.md`, "same"),
      () =>
        fauxAssistantMessage(fauxToolCall("ls", {}, { id: "same" }), toolUse),
      prepareUnsourcedStep,
      askStep,
      checkUnsourcedStep,
      accepted,
      cardStep,
    ],
    sources: source,
  });
  await send(started.session, "goal", {
    kind: "message",
    text: goal,
  });
  const [gapQuestion] = pending(started.session.view().record);
  assert.ok(gapQuestion, "the canonical gap question is pending");
  assert.equal(
    consentFor(started.session.view().record.entries, 1, scope),
    false,
    "the choice itself is the consent, not the ask"
  );
  await send(started.session, "gap-answer", {
    answer: { kind: "submit", values: ["general-practice"] },
    kind: "answer",
    question: gapQuestion,
  });
  const [clarification] = pending(started.session.view().record);
  assert.ok(clarification, "the later ungraded clarification is pending");
  await send(started.session, "clarification-answer", {
    answer: { kind: "submit", values: ["one"] },
    kind: "answer",
    question: clarification,
  });

  const view = started.session.view().record;
  assert.equal(savedPreparations(view.entries).length, 1);
  assert.equal(savedReceipts(view.entries).length, 1);
  assert.equal(pending(view).length, 1, "the exact checked card is pending");
  assert.equal(
    consentFor(view.entries, 1, scope),
    true,
    "later preparation, discovery and question results cannot erase consent"
  );

  const reopened = await started.sessions.open(started.session.id);
  assert.equal(
    consentFor(reopened.view().record.entries, 1, scope),
    true,
    "occurrence identity survives reload"
  );
  assert.equal(pending(reopened.view().record).length, 1);
  assert.equal(
    savedReceipts(reopened.view().record.entries).length,
    1,
    "the single receipt stayed saved across reload"
  );
});

function failedAsk(stopReason: "aborted" | "error" | "length") {
  return fauxAssistantMessage(
    fauxToolCall(
      "ask_user_question",
      {
        options: [{ label: "One" }, { label: "Two" }],
        question: "Which scope?",
      },
      { id: "failed-ask" }
    ),
    { stopReason }
  );
}

const acceptVerdict = fauxAssistantMessage(
  JSON.stringify({
    reason: "The quoted sentence supports the question.",
    support: [1],
    verdict: "accept",
  })
);

function prepareSourcedStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_prepare",
      {
        action: "commit",
        brief: {
          anchors: [learnerHandleFrom(context)],
          coverage: {},
          criteria: [
            {
              ability: "Explain shared work",
              evidence: [
                {
                  end: 30,
                  handle: handleFrom(context),
                  start: 0,
                },
              ],
              expectation: "Names waiting",
              id: "c1",
              mode: "sourced",
            },
          ],
          goal,
        },
        predecessor: null,
        targetRevision: targetRevisionFrom(context),
      },
      { id: "prepare" }
    ),
    toolUse
  );
}

function checkSourcedStep(context: Context) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_question_check",
      {
        briefId: briefIdFrom(context),
        criterionId: "c1",
        evidence: [{ end: 30, handle: handleFrom(context), start: 0 }],
        targetRevision: targetRevisionFrom(context),
        tool: "probe",
        ...candidate,
      },
      { id: "check" }
    ),
    toolUse
  );
}

function failedCardStep(stopReason: "aborted" | "error" | "length") {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe",
        { ...candidate, supportReceipt: receiptFrom(context) },
        { id: "failed-card" }
      ),
      { stopReason }
    );
}

for (const stopReason of ["aborted", "error", "length"] as const) {
  test(`B2: a stamped ${stopReason} assistant payload with a valid ask saves with no runnable card and reopens`, async (t) => {
    const source = await sourceFolder(t);
    const responses = [
      failedAsk(stopReason),
      ...(stopReason === "length" ? [fauxAssistantMessage("Stopped.")] : []),
    ];
    const started = await probeSession(t, { responses, sources: source });
    await send(started.session, "goal", {
      kind: "message",
      text: goal,
    });
    const view = started.session.view();
    const assistant = view.record.entries.find(
      (entry) => entry.kind === "assistant"
    );
    assert.ok(assistant?.kind === "assistant");
    assert.equal(assistant.message.stopReason, stopReason);
    assert.equal(assistant.questions.length, 0);
    assert.ok(
      assistant.message.content.some((block) => block.type === "toolCall"),
      "the failed payload is preserved"
    );
    assert.equal(view.record.questions.length, 0);

    const reopened = await started.sessions.open(started.session.id);
    const again = reopened
      .view()
      .record.entries.find((entry) => entry.kind === "assistant");
    assert.ok(again?.kind === "assistant");
    assert.equal(again.message.stopReason, stopReason);
    assert.equal(again.questions.length, 0);
  });

  test(`B2: a stamped ${stopReason} assistant payload with a receipt-backed diagnostic saves no card and reopens`, async (t) => {
    const source = await sourceFolder(t);
    const responses = [
      readStep(`${source}/guide.md`, "read"),
      prepareSourcedStep,
      checkSourcedStep,
      acceptVerdict,
      failedCardStep(stopReason),
      ...(stopReason === "length" ? [fauxAssistantMessage("Stopped.")] : []),
    ];
    const started = await probeSession(t, { responses, sources: source });
    await send(started.session, "goal", {
      kind: "message",
      text: goal,
    });
    const view = started.session.view().record;
    assert.equal(savedPreparations(view.entries).length, 1);
    assert.equal(savedReceipts(view.entries).length, 1);
    assert.equal(view.questions.length, 0);
    const failed = view.entries.find(
      (entry) =>
        entry.kind === "assistant" && entry.message.stopReason === stopReason
    );
    assert.ok(failed?.kind === "assistant");
    assert.equal(failed.questions.length, 0);
    assert.ok(
      failed.message.content.some((block) => block.type === "toolCall")
    );

    const reopened = await started.sessions.open(started.session.id);
    assert.equal(
      savedReceipts(reopened.view().record.entries).length,
      1,
      "an unused receipt survives the failed payload"
    );
    assert.equal(reopened.view().record.questions.length, 0);
  });
}

test("B2: record invariants accept card-less failed/aborted/length payloads and keep true mismatches", async (t) => {
  const source = await sourceFolder(t);
  const started = await probeSession(t, {
    responses: [
      fauxAssistantMessage(
        fauxToolCall(
          "ask_user_question",
          {
            options: [{ label: "One" }, { label: "Two" }],
            question: "Which scope?",
          },
          { id: "saved-ask" }
        ),
        toolUse
      ),
    ],
    sources: source,
  });
  await send(started.session, "goal", {
    kind: "message",
    text: goal,
  });
  assert.equal(pending(started.session.view().record).length, 1);
  const raw = JSON.parse(
    await readFile(sessionFile(started.labs, started.session.id), "utf8")
  ) as {
    entries: {
      kind: string;
      message?: { stopReason?: string };
      questions?: readonly unknown[];
    }[];
  };
  const at = raw.entries.findIndex((entry) => entry.kind === "assistant");
  assert.notEqual(at, -1);
  const saved = raw.entries[at];
  assert.ok(saved?.questions && saved.questions.length > 0);

  for (const stopReason of ["aborted", "error", "length"] as const) {
    const file = decodeFile({
      ...raw,
      entries: raw.entries.map((entry, index) =>
        index === at
          ? {
              ...entry,
              message: { ...entry.message, stopReason },
              questions: [],
            }
          : entry
      ),
    });
    assert.equal(
      file.entries[at]?.kind === "assistant"
        ? file.entries[at].questions.length
        : -1,
      0
    );
    const first = repair(file, Date.now());
    const second = repair(first.next, Date.now());
    assert.deepEqual(second.report, {
      addedHandoff: false,
      interrupted: [],
      reposed: [],
    });
  }

  assert.throws(
    () =>
      decodeFile({
        ...raw,
        entries: raw.entries.map((entry, index) =>
          index === at
            ? {
                ...entry,
                message: { ...entry.message, stopReason: "aborted" },
              }
            : entry
        ),
      }),
    MISMATCH,
    "a real saved-card mismatch is still an error"
  );
});
