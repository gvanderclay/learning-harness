import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { type FauxRuntime, faux } from "@learning-harness/models";
import { loadLearningProbePrompt } from "@learning-harness/phases";
import {
  candidateFingerprint,
  candidateOf,
  GAP_OPTIONS,
  GAP_VALUES,
  gapQuestionText,
  generalPracticeConsent,
} from "@learning-harness/questions";
import { memoryFolders } from "@learning-harness/sources";
import { history, snapshot } from "../src/history.ts";
import type { Session } from "../src/index.ts";
import { checkPacket, runVerifier } from "../src/probe-verifier.ts";
import {
  historical,
  labsDirectory,
  pending,
  promptsDirectory,
  send,
  settled,
  withWebPrompt,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const BRIEF_ID = /Preparation (?<id>probe-brief:\S+|b\d+) accepted/mu;
const GAP_ID = /(?:Gap |gapId:\n)(?<id>probe-gap:\S+)(?: recorded|$)/mu;
const RECEIPT_ID = /supportReceipt:\s+(?<id>\S+?)(?:\.|$)/mu;
const TEXT_HANDLE = /^- (?<handle>s\d+) \[text\]/mu;
const LEARNER_HANDLE = /^- (?<handle>l\d+) \[learner\]/gmu;
const TARGET_REVISION = /Current target revision: (?<revision>\d+)\./u;
const EARLIER_OR_UNSAVED = /earlier saved|names no saved result/u;
const BATCH_MUTATION = /batch that changes preparation/u;
const STALE_PREPARATION = /stale preparation or target revision/u;
const DELIVERED_BODY = /inside the delivered body/u;
const DELIVERED_SPAN = /does not match the saved delivered span/u;
const RECEIPT_FINGERPRINT = /differs from the one the receipt approved/u;
const GENERAL_PRACTICE = /No general-practice consent is saved/u;
const CHECKER_PROMPT = /You check one proposed diagnostic question/u;
const PACKET_OVERSIZE = /exceeds 32768 bytes/u;
const SAME_BATCH_MUTATOR = /already ran in this batch/u;
const SPAN_LIMIT = /at most 3/u;
const OUTSIDE_FOLDERS = /outside the current allowed folders/u;
const guide =
  "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n";
const stem =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const explanation =
  "All concurrent misses reach the database without coordination.";
const scope = "consistent hashing and replica failover";
const options = [
  { label: "One", value: "one" },
  { label: "Many", value: "many" },
];

function requestText(context: Context): string {
  return context.messages
    .flatMap((message) => {
      if (typeof message.content === "string") {
        return [message.content];
      }
      return (
        message.content as readonly { text?: string; type: string }[]
      ).flatMap((block) =>
        block.type === "text" && block.text ? [block.text] : []
      );
    })
    .join("\n");
}

function briefIdFrom(context: Context): string {
  const match = BRIEF_ID.exec(requestText(context));
  assert.ok(match, "no accepted brief id in provider context");
  return match.groups?.id ?? "";
}

function gapIdFrom(context: Context): string {
  const match = GAP_ID.exec(requestText(context));
  assert.ok(match, "no saved gap id in provider context");
  return match.groups?.id ?? "";
}

function receiptFrom(context: Context): string {
  const match = RECEIPT_ID.exec(requestText(context));
  assert.ok(match, "no support receipt in provider context");
  return match.groups?.id ?? "";
}

function handleFrom(context: Context): string {
  const [system] = context.messages;
  const prompt = typeof system?.content === "string" ? system.content : "";
  const match = TEXT_HANDLE.exec(prompt);
  assert.ok(
    match,
    `no text evidence handle in the provider-visible catalog: ${prompt.slice(-1500)}`
  );
  return match.groups?.handle ?? "";
}

function systemPrompt(context: Context): string {
  const [system] = context.messages;
  return typeof system?.content === "string" ? system.content : "";
}

/** The latest learner-origin handle visible in the bounded catalog (l1, l2, ...). */
function learnerHandleFrom(context: Context): string {
  const matches = [...systemPrompt(context).matchAll(LEARNER_HANDLE)];
  assert.ok(
    matches.length > 0,
    "no learner handle in the provider-visible catalog"
  );
  return matches.at(-1)?.groups?.handle ?? "";
}

/** The current target revision, exposed in the same bounded catalog header. */
function targetRevisionFrom(context: Context): number {
  const match = TARGET_REVISION.exec(systemPrompt(context));
  assert.ok(
    match,
    "no current target revision in the provider-visible catalog"
  );
  return Number(match.groups?.revision);
}

async function sourceFolder(t: { after: (fn: () => Promise<void>) => void }) {
  await resolve(".scratch/tmp", ".");
  const directory = await mkdtemp(resolve(".scratch/tmp/sgp-gates-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  await writeFile(join(directory, "guide.md"), guide);
  return directory;
}

async function newSession(
  t: Parameters<typeof labsDirectory>[0],
  sources: string,
  responses: readonly unknown[],
  mechanics: "choice" | "recall" = "choice",
  debugCaptureDirectory?: string
): Promise<{
  readonly folders: ReturnType<typeof memoryFolders>;
  readonly labs: string;
  readonly scripted: FauxRuntime;
  readonly session: Session;
}> {
  const labs = await labsDirectory(t);
  const folders = memoryFolders();
  await folders.write({ folders: [sources] });
  const scripted = faux(responses as never);
  const { Sessions: SessionsClass } = await import("../src/index.ts");
  const sessions = await SessionsClass.start({
    learningDirectory: join(labs, "../learning"),
    ...(debugCaptureDirectory ? { debugCaptureDirectory } : {}),
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders, protectedRoots: [] },
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "source-grounded-gates",
    mechanics,
  });
  return { folders, labs, scripted, session };
}

function readStep(path: string, params: Record<string, unknown> = {}) {
  return fauxAssistantMessage(
    fauxToolCall("read", { path, ...params }, { id: "read" }),
    toolUse
  );
}

function prepareStep(input: {
  readonly criteria: (handle: string) => readonly unknown[];
  readonly coverage?: Record<string, unknown>;
  readonly goal?: string;
  readonly predecessor?: "current" | null;
  readonly targetRevision?: number;
}) {
  return (context: Context) => {
    const handle = handleFrom(context);
    const predecessor =
      input.predecessor === "current" ? briefIdFrom(context) : null;
    return fauxAssistantMessage(
      fauxToolCall(
        "probe_prepare",
        {
          action: "commit",
          brief: {
            anchors: [learnerHandleFrom(context)],
            coverage: input.coverage ?? {},
            criteria: input.criteria(handle),
            goal: input.goal ?? "Understand single-flight caching.",
          },
          predecessor,
          targetRevision: input.targetRevision ?? targetRevisionFrom(context),
        } as never,
        { id: "prepare" }
      ),
      toolUse
    );
  };
}

function sourcedCriterion(
  handle: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    ability: "Explain the stampede guard",
    evidence: [{ end: guide.indexOf(";"), handle, start: 0 }],
    expectation:
      "Names concurrent misses and the single shared read the others wait on.",
    id: "c1",
    mode: "sourced",
    ...overrides,
  };
}

function checkStep(
  input: {
    readonly briefId?: string;
    readonly evidence?: readonly unknown[];
    readonly criterionId?: string;
    readonly tool?: "probe" | "recall";
    readonly payload?: Record<string, unknown>;
  } = {}
) {
  return (context: Context) => {
    const handle = handleFrom(context);
    return fauxAssistantMessage(
      fauxToolCall(
        "probe_question_check",
        {
          briefId: input.briefId ?? briefIdFrom(context),
          correctAnswer: "many",
          criterionId: input.criterionId ?? "c1",
          evidence: input.evidence ?? [
            { end: guide.indexOf(";"), handle, start: 0 },
          ],
          explanation,
          options,
          question: stem,
          targetRevision: targetRevisionFrom(context),
          tool: input.tool ?? "probe",
          ...input.payload,
        } as never,
        { id: "check" }
      ),
      toolUse
    );
  };
}

function cardStep(
  input: {
    readonly receipt?: string;
    readonly payload?: Record<string, unknown>;
    readonly tool?: "probe" | "recall";
  } = {}
) {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        input.tool ?? "probe",
        {
          correctAnswer: "many",
          explanation,
          options,
          question: stem,
          supportReceipt: input.receipt ?? receiptFrom(context),
          ...input.payload,
        },
        { id: "card" }
      ),
      toolUse
    );
}

function acceptVerdict(support = [1]) {
  return fauxAssistantMessage(
    JSON.stringify({
      reason: "The quoted sentence entails the question and key.",
      support,
      verdict: "accept",
    })
  );
}

function refusalText(
  view: ReturnType<Session["view"]>["record"],
  tool: string
) {
  return view.entries.flatMap((entry) =>
    entry.kind === "tool" &&
    entry.message.toolName === tool &&
    entry.message.isError
      ? [
          (entry.message.content as readonly { text?: string; type: string }[])
            .flatMap((block) =>
              block.type === "text" && block.text ? [block.text] : []
            )
            .join("\n"),
        ]
      : []
  );
}

test("A2: a read and commit in one batch cannot cite the unsaved read", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    fauxAssistantMessage(
      [
        fauxToolCall("read", { path: sourcePath }, { id: "read" }),
        fauxToolCall(
          "probe_prepare",
          {
            action: "commit",
            brief: {
              anchors: ["l1"],
              coverage: {},
              criteria: [sourcedCriterion("s1")],
              goal: "Understand single-flight caching.",
            },
            predecessor: null,
            targetRevision: 1,
          },
          { id: "prepare" }
        ),
      ],
      toolUse
    ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const refusals = refusalText(view, "probe_prepare");
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", EARLIER_OR_UNSAVED);
  assert.equal(
    view.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        entry.message.toolName === "probe_prepare" &&
        !entry.message.isError
    ).length,
    0
  );
});

test("A2: commit plus a receipt-backed grade in one batch is refused", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    checkStep(),
    acceptVerdict(),
    fauxAssistantMessage("Checked."),
    (context: Context) =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [sourcedCriterion(handleFrom(context))],
                goal: "Understand single-flight caching.",
              },
              predecessor: briefIdFrom(context),
              targetRevision: targetRevisionFrom(context),
            },
            { id: "prepare" }
          ),
          fauxToolCall(
            "probe",
            {
              correctAnswer: "many",
              explanation,
              options,
              question: stem,
              supportReceipt: receiptFrom(context),
            },
            { id: "card" }
          ),
        ],
        toolUse
      ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  await send(session, "continue", { kind: "message", text: "Continue." });
  const view = session.view().record;
  assert.equal(pending(view).length, 0);
  const refusals = refusalText(view, "probe");
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", BATCH_MUTATION);
});

test("A2: a used receipt cannot authorize a second card", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    checkStep(),
    acceptVerdict(),
    cardStep(),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe",
          {
            correctAnswer: "many",
            explanation,
            options,
            question: stem,
            supportReceipt: receiptFrom(context),
          },
          { id: "card2" }
        ),
        toolUse
      ),
    fauxAssistantMessage("Stopped."),
    // A tool-less reply right after a tool result stalls the probe, so the run nudges once
    // (stall.ts); the second reply exhausts redirection and offers Try again.
    fauxAssistantMessage("Still stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const first = session.view().record;
  assert.equal(pending(first).length, 1);
  await send(session, "answer", {
    answer: { confidence: 70, kind: "submit", values: ["many"] },
    kind: "answer",
    question: pending(first)[0] ?? ("" as never),
  });
  const view = session.view().record;
  assert.equal(pending(view).length, 0);
  const refusals = refusalText(view, "probe").filter((text) =>
    text.includes("already used")
  );
  assert.equal(refusals.length, 1);
  assert.ok(view.turn.kind === "settled" && view.turn.outcome === "stalled");
  assert.equal(session.view().recovery.kind, "reply-stalled");
});

test("A2: a reopen makes an earlier receipt stale for a later grade", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    checkStep(),
    acceptVerdict(),
    fauxAssistantMessage("Checked."),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "reopen",
            anchor: learnerHandleFrom(context),
            expectedRevision: targetRevisionFrom(context),
            goal: "Understand replica failover instead.",
          },
          { id: "reopen" }
        ),
        toolUse
      ),
    prepareStep({
      criteria: (handle) => [sourcedCriterion(handle)],
      predecessor: null,
      targetRevision: 2,
    }),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe",
          {
            correctAnswer: "many",
            explanation,
            options,
            question: stem,
            supportReceipt: receiptFrom(context),
          },
          { id: "card" }
        ),
        toolUse
      ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  await send(session, "change", {
    kind: "message",
    text: "Actually I need replica failover.",
  });
  const view = session.view().record;
  assert.equal(pending(view).length, 0);
  const refusals = refusalText(view, "probe");
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", STALE_PREPARATION);
});

test("A3: generated notices, truncated-away text, forged quotes and search output cannot support a criterion", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const firstLineEnd = guide.indexOf("\n");
  const responses = [
    readStep(sourcePath, { limit: 1 }),
    fauxAssistantMessage(
      fauxToolCall(
        "grep",
        { path: sourcePath, pattern: "Single-flight" },
        { id: "grep" }
      ),
      toolUse
    ),
    (context: Context) => {
      const handle = handleFrom(context);
      return fauxAssistantMessage(
        [
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  sourcedCriterion(handle, {
                    evidence: [{ end: firstLineEnd + 20, handle, start: 0 }],
                  }),
                ],
                goal: "Understand single-flight caching.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: "notice" }
          ),
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  sourcedCriterion(handle, {
                    evidence: [
                      { end: guide.length, handle, start: guide.length - 5 },
                    ],
                  }),
                ],
                goal: "Understand single-flight caching.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: "truncated" }
          ),
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  sourcedCriterion(handle, {
                    evidence: [
                      {
                        end: guide.indexOf(";"),
                        handle,
                        quote: "forged quotation",
                        start: 0,
                      },
                    ],
                  }),
                ],
                goal: "Understand single-flight caching.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: "quote" }
          ),
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  sourcedCriterion("s2", {
                    evidence: [{ end: 10, handle: "s2", start: 0 }],
                  }),
                ],
                goal: "Understand single-flight caching.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: "search" }
          ),
        ],
        toolUse
      );
    },
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const refusals = refusalText(view, "probe_prepare");
  assert.equal(refusals.length, 4);
  assert.match(refusals[0] ?? "", DELIVERED_BODY);
  assert.match(refusals[1] ?? "", DELIVERED_BODY);
  assert.match(refusals[2] ?? "", DELIVERED_SPAN);
  assert.match(refusals[3] ?? "", EARLIER_OR_UNSAVED);
  assert.equal(
    view.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        entry.message.toolName === "probe_prepare" &&
        !entry.message.isError
    ).length,
    0
  );
});

test("A5: a changed stem, labels, options, key, explanation, details or multiSelect cannot reuse a receipt", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    checkStep(),
    acceptVerdict(),
    fauxAssistantMessage("Checked."),
    (context: Context) => {
      const receipt = receiptFrom(context);
      const base = {
        correctAnswer: "many",
        explanation,
        options,
        question: stem,
        supportReceipt: receipt,
      };
      return fauxAssistantMessage(
        [
          fauxToolCall(
            "probe",
            { ...base, question: `${stem} Changed.` },
            { id: "stem" }
          ),
          fauxToolCall(
            "probe",
            {
              ...base,
              options: [
                { label: "Exactly one", value: "one" },
                { label: "Many", value: "many" },
              ],
            },
            { id: "label" }
          ),
          fauxToolCall(
            "probe",
            {
              ...base,
              options: [
                { label: "One", value: "one-renamed" },
                { label: "Many", value: "many" },
              ],
            },
            { id: "option" }
          ),
          fauxToolCall(
            "probe",
            { ...base, correctAnswer: "one" },
            { id: "key" }
          ),
          fauxToolCall(
            "probe",
            { ...base, explanation: "A different explanation." },
            { id: "explanation" }
          ),
          fauxToolCall(
            "probe",
            { ...base, details: "Added scenario details." },
            { id: "details" }
          ),
          fauxToolCall(
            "probe",
            { ...base, multiSelect: true },
            { id: "multi" }
          ),
        ],
        toolUse
      );
    },
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  await send(session, "continue", { kind: "message", text: "Continue." });
  const view = session.view().record;
  assert.equal(pending(view).length, 0);
  const refusals = refusalText(view, "probe");
  assert.equal(refusals.length, 7);
  for (const text of refusals) {
    assert.match(text, RECEIPT_FINGERPRINT);
  }
});

test("A6: only the exact canonical general-practice answer consents", () => {
  assert.equal(
    generalPracticeConsent({
      kind: "ask",
      values: [GAP_VALUES.generalPractice],
    }),
    true
  );
  assert.equal(
    generalPracticeConsent({
      kind: "ask",
      other: "use my notes",
      values: [GAP_VALUES.generalPractice],
    }),
    false
  );
  assert.equal(
    generalPracticeConsent({
      kind: "ask",
      values: [GAP_VALUES.generalPractice, GAP_VALUES.stop],
    }),
    false
  );
  assert.equal(
    generalPracticeConsent({ kind: "ask", values: [GAP_VALUES.lookAgain] }),
    false
  );
  assert.equal(generalPracticeConsent({ kind: "skip" }), false);
  assert.equal(
    generalPracticeConsent({
      dontKnow: true,
      kind: "ask",
      values: [GAP_VALUES.generalPractice],
    }),
    false
  );
});

test("A6: a saved canonical gap answer consents only for its exact scope", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "report_gap",
            note: "The saved material does not cover this scope.",
            priorAnchors: [handleFrom(context)],
            scope,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "gap" }
        ),
        toolUse
      ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_source_gap",
          {
            gapId: gapIdFrom(context),
            targetRevision: targetRevisionFrom(context),
          },
          { id: "gap-card" }
        ),
        toolUse
      ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "commit",
            brief: {
              anchors: [learnerHandleFrom(context)],
              coverage: {},
              criteria: [
                {
                  ability: "Reason about replica failover",
                  consentScope: scope,
                  evidence: [],
                  expectation: "Names a failover trade-off in this scope.",
                  id: "c1",
                  mode: "consented-unsourced",
                },
              ],
              goal: "Understand distributed cache design.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "consent" }
        ),
        toolUse
      ),
    fauxAssistantMessage("Prepared."),
  ];
  const { session, scripted } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand distributed cache design.",
  });
  const card = session.view().record;
  assert.equal(card.questions.length, 1);
  const [open] = pending(card);
  assert.ok(open);
  const question = card.questions[0]?.entry;
  assert.equal(question?.face.kind, "ask");
  // Intentional new-feature change: a fresh card states unprepared support, not absence.
  // Independent literals; the frozen legacy fixtures in the record test keep the old copy.
  assert.equal(
    question?.face.text,
    `I haven't prepared source support for: ${scope}. How should I proceed?`
  );
  assert.notEqual(question?.face.text, gapQuestionText(scope));
  assert.deepEqual(question?.face.options, [
    {
      label: "Look again for supporting material",
      value: GAP_VALUES.lookAgain,
    },
    {
      label: "Use general practice for this scope, without source support",
      value: GAP_VALUES.generalPractice,
    },
    { label: "Narrow or change the goal", value: GAP_VALUES.narrow },
    { label: "Stop here", value: GAP_VALUES.stop },
  ]);
  assert.equal(question?.face.multiSelect, false);
  assert.deepEqual(question?.key, { kind: "ask" });
  await send(session, "answer", {
    answer: {
      confidence: 60,
      kind: "submit",
      values: [GAP_VALUES.generalPractice],
    },
    kind: "answer",
    question: open,
  });
  const view = session.view().record;
  const gapReport = view.entries.find(
    (entry) =>
      entry.kind === "tool" &&
      entry.message.toolName === "probe_prepare" &&
      !entry.message.isError &&
      (entry.message.details as { kind?: string }).kind === "probe-gap"
  );
  assert.ok(gapReport?.kind === "tool");
  const gapDetails = gapReport.message.details as {
    gap?: {
      presentationRevision?: unknown;
      scope?: string;
      targetRevision?: number;
    };
  };
  assert.equal(gapDetails.gap?.presentationRevision, 2);
  assert.equal(gapDetails.gap?.scope, scope);
  assert.equal(gapDetails.gap?.targetRevision, 1);
  const preparation = view.entries.find(
    (entry) =>
      entry.kind === "tool" &&
      entry.message.toolName === "probe_prepare" &&
      !entry.message.isError &&
      (entry.message.details as { kind?: string }).kind === "probe-preparation"
  );
  assert.ok(preparation?.kind === "tool");
  const details = preparation.message.details as {
    preparation?: {
      criteria?: readonly { consentScope?: string; mode?: string }[];
    };
  };
  assert.equal(details.preparation?.criteria?.[0]?.mode, "consented-unsourced");
  assert.equal(details.preparation?.criteria?.[0]?.consentScope, scope);
  assert.equal(scripted.remainingResponses(), 0);
});

test("A6: a nonblank Other alongside general practice does not consent", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const answers = [
    { other: "use my own notes instead", values: [GAP_VALUES.generalPractice] },
    { values: [GAP_VALUES.generalPractice, GAP_VALUES.stop] },
    { values: [GAP_VALUES.lookAgain] },
    { kind: "skip" as const },
  ];
  for (const [index, answer] of answers.entries()) {
    const responses = [
      readStep(sourcePath),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_prepare",
            {
              action: "report_gap",
              priorAnchors: [handleFrom(context)],
              scope,
              targetRevision: targetRevisionFrom(context),
            },
            { id: `gap-${index}` }
          ),
          toolUse
        ),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_source_gap",
            {
              gapId: gapIdFrom(context),
              targetRevision: targetRevisionFrom(context),
            },
            { id: `card-${index}` }
          ),
          toolUse
        ),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  {
                    ability: "Reason about replica failover",
                    consentScope: scope,
                    evidence: [],
                    expectation: "Names a failover trade-off in this scope.",
                    id: "c1",
                    mode: "consented-unsourced",
                  },
                ],
                goal: "Understand distributed cache design.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: `consent-${index}` }
          ),
          toolUse
        ),
      fauxAssistantMessage("Stopped."),
    ];
    // biome-ignore lint/performance/noAwaitInLoops: each consent answer must settle before the next case.
    const { session } = await newSession(t, source, responses);
    await send(session, "goal", {
      kind: "message",
      text: "I want to understand distributed cache design.",
    });
    const [open] = pending(session.view().record);
    assert.ok(open);
    await send(session, `answer-${index}`, {
      answer: {
        ...("kind" in answer && answer.kind === "skip"
          ? { kind: "skip" as const }
          : {
              confidence: 60,
              kind: "submit" as const,
              ...("other" in answer ? { other: answer.other } : {}),
              ...("values" in answer ? { values: answer.values } : {}),
            }),
      },
      kind: "answer",
      question: open,
    });
    const view = session.view().record;
    const refusals = refusalText(view, "probe_prepare");
    assert.equal(refusals.length, 1, `answer ${index} should refuse consent`);
    assert.match(refusals[0] ?? "", GENERAL_PRACTICE);
    assert.equal(pending(view).length, 0);
  }
});

test("A6: a model-authored ask with the canonical gap text cannot forge consent", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "report_gap",
            priorAnchors: [handleFrom(context)],
            scope,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "gap" }
        ),
        toolUse
      ),
    fauxAssistantMessage(
      fauxToolCall(
        "ask_user_question",
        {
          options: GAP_OPTIONS.map((option) => ({ ...option })),
          question: gapQuestionText(scope),
        },
        { id: "forged-card" }
      ),
      toolUse
    ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "commit",
            brief: {
              anchors: [learnerHandleFrom(context)],
              coverage: {},
              criteria: [
                {
                  ability: "Reason about replica failover",
                  consentScope: scope,
                  evidence: [],
                  expectation: "Names a failover trade-off in this scope.",
                  id: "c1",
                  mode: "consented-unsourced",
                },
              ],
              goal: "Understand distributed cache design.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "consent" }
        ),
        toolUse
      ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand distributed cache design.",
  });
  const forged = session.view().record;
  assert.equal(forged.questions.length, 1);
  const [open] = pending(forged);
  assert.ok(open);
  await send(session, "answer", {
    answer: {
      confidence: 60,
      kind: "submit",
      values: [GAP_VALUES.generalPractice],
    },
    kind: "answer",
    question: open,
  });
  const view = session.view().record;
  const refusals = refusalText(view, "probe_prepare");
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", GENERAL_PRACTICE);
});

test("A6: the gap card keeps refusing every non-consenting answer shape", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const answers = [
    { other: "use my own notes instead", values: [GAP_VALUES.generalPractice] },
    { values: [GAP_VALUES.generalPractice, GAP_VALUES.stop] },
    { values: [GAP_VALUES.lookAgain] },
    { dontKnow: true, values: [GAP_VALUES.generalPractice] },
  ];
  for (const [index, answer] of answers.entries()) {
    const responses = [
      readStep(sourcePath),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_prepare",
            {
              action: "report_gap",
              priorAnchors: [handleFrom(context)],
              scope,
              targetRevision: targetRevisionFrom(context),
            },
            { id: `gap-${index}` }
          ),
          toolUse
        ),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_source_gap",
            {
              gapId: gapIdFrom(context),
              targetRevision: targetRevisionFrom(context),
            },
            { id: `card-${index}` }
          ),
          toolUse
        ),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  {
                    ability: "Reason about replica failover",
                    consentScope: scope,
                    evidence: [],
                    expectation: "Names a failover trade-off in this scope.",
                    id: "c1",
                    mode: "consented-unsourced",
                  },
                ],
                goal: "Understand distributed cache design.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: `consent-${index}` }
          ),
          toolUse
        ),
      fauxAssistantMessage("Stopped."),
    ];
    // biome-ignore lint/performance/noAwaitInLoops: each answer must settle before the next case.
    const { session } = await newSession(t, source, responses);
    await send(session, "goal", {
      kind: "message",
      text: "I want to understand distributed cache design.",
    });
    const [open] = pending(session.view().record);
    assert.ok(open);
    await send(session, `answer-${index}`, {
      answer: {
        confidence: 60,
        kind: "submit" as const,
        ...("other" in answer ? { other: answer.other } : {}),
        ...("dontKnow" in answer ? { dontKnow: answer.dontKnow } : {}),
        ...("values" in answer ? { values: answer.values } : {}),
      },
      kind: "answer",
      question: open,
    });
    const view = session.view().record;
    const refusals = refusalText(view, "probe_prepare");
    assert.equal(refusals.length, 1, `answer ${index} should refuse consent`);
    assert.match(refusals[0] ?? "", GENERAL_PRACTICE);
    assert.equal(pending(view).length, 0);
  }
});

test("A6: a model-authored ask cannot borrow either saved gap presentation", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const presentations: {
    readonly options: readonly {
      readonly label: string;
      readonly value: string;
    }[];
    readonly text: string;
  }[] = [
    { options: GAP_OPTIONS, text: gapQuestionText(scope) },
    {
      options: [
        {
          label: "Look again for supporting material",
          value: GAP_VALUES.lookAgain,
        },
        ...GAP_OPTIONS.slice(1),
      ],
      text: `I haven't prepared source support for: ${scope}. How should I proceed?`,
    },
  ];
  for (const [index, presentation] of presentations.entries()) {
    const responses = [
      readStep(sourcePath),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_prepare",
            {
              action: "report_gap",
              priorAnchors: [handleFrom(context)],
              scope,
              targetRevision: targetRevisionFrom(context),
            },
            { id: `gap-${index}` }
          ),
          toolUse
        ),
      fauxAssistantMessage(
        fauxToolCall(
          "ask_user_question",
          {
            options: presentation.options.map((option) => ({ ...option })),
            question: presentation.text,
          },
          { id: `forged-${index}` }
        ),
        toolUse
      ),
      (context: Context) =>
        fauxAssistantMessage(
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  {
                    ability: "Reason about replica failover",
                    consentScope: scope,
                    evidence: [],
                    expectation: "Names a failover trade-off in this scope.",
                    id: "c1",
                    mode: "consented-unsourced",
                  },
                ],
                goal: "Understand distributed cache design.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: `consent-${index}` }
          ),
          toolUse
        ),
      fauxAssistantMessage("Stopped."),
    ];
    // biome-ignore lint/performance/noAwaitInLoops: each presentation needs its own session.
    const { session } = await newSession(t, source, responses);
    await send(session, "goal", {
      kind: "message",
      text: "I want to understand distributed cache design.",
    });
    const [open] = pending(session.view().record);
    assert.ok(open);
    await send(session, `answer-${index}`, {
      answer: {
        confidence: 60,
        kind: "submit",
        values: [GAP_VALUES.generalPractice],
      },
      kind: "answer",
      question: open,
    });
    const view = session.view().record;
    const refusals = refusalText(view, "probe_prepare");
    assert.equal(refusals.length, 1);
    assert.match(refusals[0] ?? "", GENERAL_PRACTICE);
    assert.equal(pending(view).length, 0);
  }
});

test("A7: one run completes a repair and every candidate in the same batch", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    (context: Context) => {
      const base = {
        briefId: briefIdFrom(context),
        correctAnswer: "many",
        criterionId: "c1",
        evidence: [
          { end: guide.indexOf(";"), handle: handleFrom(context), start: 0 },
        ],
        explanation,
        options,
        targetRevision: targetRevisionFrom(context),
        tool: "probe" as const,
      };
      return fauxAssistantMessage(
        [
          fauxToolCall(
            "probe_question_check",
            { ...base, question: `${stem} A` },
            { id: "check-a" }
          ),
          fauxToolCall(
            "probe_question_check",
            { ...base, question: `${stem} B` },
            { id: "check-b" }
          ),
          fauxToolCall(
            "probe_question_check",
            { ...base, question: `${stem} C` },
            { id: "check-c" }
          ),
        ],
        toolUse
      );
    },
    (context: Context) => {
      const [system] = context.messages;
      assert.equal(system?.role, "system");
      const tools = system?.role === "system" ? (system.toolsAdded ?? []) : [];
      assert.deepEqual(tools, []);
      assert.match(String(system?.content ?? ""), CHECKER_PROMPT);
      return fauxAssistantMessage("not a JSON verdict");
    },
    acceptVerdict(),
    acceptVerdict(),
    acceptVerdict(),
    fauxAssistantMessage("Checks completed."),
    // A tool-less reply right after a tool result stalls the probe, so the run nudges once
    // (stall.ts); the second reply exhausts redirection and offers Try again.
    fauxAssistantMessage("Still checking."),
  ];
  const { session, scripted } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const checks = view.entries.flatMap((entry) =>
    entry.kind === "tool" && entry.message.toolName === "probe_question_check"
      ? [entry]
      : []
  );
  assert.equal(checks.length, 3);
  assert.ok(checks.every((entry) => !entry.message.isError));
  assert.deepEqual(
    checks.map((entry) => (entry.message.details as { kind?: string }).kind),
    ["probe-question-check", "probe-question-check", "probe-question-check"]
  );
  assert.equal(view.questions.length, 0);
  assert.ok(view.turn.kind === "settled");
  assert.equal(view.turn.outcome, "stalled");
  assert.equal(session.view().recovery.kind, "reply-stalled");
  assert.equal(scripted.remainingResponses(), 0);
});

test("A7: reject, uncertain and provider failure issue no receipt", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    (context: Context) => {
      const base = {
        briefId: briefIdFrom(context),
        correctAnswer: "many",
        criterionId: "c1",
        evidence: [
          { end: guide.indexOf(";"), handle: handleFrom(context), start: 0 },
        ],
        explanation,
        options,
        targetRevision: targetRevisionFrom(context),
        tool: "probe" as const,
      };
      return fauxAssistantMessage(
        [
          fauxToolCall(
            "probe_question_check",
            { ...base, question: `${stem} reject` },
            { id: "reject" }
          ),
          fauxToolCall(
            "probe_question_check",
            { ...base, question: `${stem} uncertain` },
            { id: "uncertain" }
          ),
          fauxToolCall(
            "probe_question_check",
            { ...base, question: `${stem} failure` },
            { id: "failure" }
          ),
        ],
        toolUse
      );
    },
    fauxAssistantMessage(
      '{"support":[],"reason":"The key is not supported.","verdict":"reject"}'
    ),
    fauxAssistantMessage(
      '{"support":[],"reason":"The support is ambiguous.","verdict":"uncertain"}'
    ),
    fauxAssistantMessage("", {
      errorMessage: "provider failed",
      stopReason: "error",
    }),
    fauxAssistantMessage("Stopped."),
  ];
  const { session, scripted } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const checks = view.entries.filter(
    (entry) =>
      entry.kind === "tool" && entry.message.toolName === "probe_question_check"
  );
  assert.equal(checks.length, 3);
  assert.ok(
    checks.every((entry) => entry.kind === "tool" && entry.message.isError)
  );
  const texts = checks.flatMap((entry) =>
    entry.kind === "tool"
      ? entry.message.content.flatMap((block) =>
          block.type === "text" ? [block.text] : []
        )
      : []
  );
  assert.ok(
    texts.some((text) => text.includes("Question check verdict: reject."))
  );
  assert.ok(
    texts.some((text) => text.includes("Question check verdict: uncertain."))
  );
  assert.ok(
    texts
      .slice(0, 2)
      .every((text) =>
        text.includes("Do not resend the same question. Keep this private.")
      )
  );
  assert.ok(texts.some((text) => text.includes("checker request failed")));
  assert.equal(
    view.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        (entry.message.details as { kind?: string }).kind ===
          "probe-question-check"
    ).length,
    0
  );
  assert.equal(scripted.remainingResponses(), 0);
});

test("A7: an oversize check packet fails before a verifier request", () => {
  const criterion = {
    ability: "a".repeat(1000),
    evidence: [],
    expectation: "e".repeat(1000),
    id: "c1",
    mode: "sourced" as const,
  };
  const question = {
    askedAt: 0,
    face: {
      kind: "probe" as const,
      multiSelect: false,
      options: [],
      text: "q".repeat(40_000),
    },
    id: "q" as never,
    key: { correctValues: [], explanation: "e", kind: "probe" as const },
    source: { assistantId: "a", ordinal: 0 },
  };
  const result = checkPacket({
    criterion,
    evidence: [],
    goal: "g",
    question,
    tool: "probe",
  });
  assert.ok("error" in result);
  assert.match(result.error, PACKET_OVERSIZE);
});

test("A7: concurrent verifier candidates each complete without a shared cap", async () => {
  const scripted = faux([
    acceptVerdict(),
    acceptVerdict(),
    acceptVerdict(),
    acceptVerdict(),
  ]);
  const results = await Promise.all(
    Array.from({ length: 4 }, () =>
      runVerifier({
        packet: "{}",
        runtime: scripted.runtime,
        signal: undefined,
        supportCount: 1,
      })
    )
  );
  assert.equal(results.filter((result) => "verdict" in result).length, 4);
  assert.equal(results.filter((result) => "error" in result).length, 0);
  assert.equal(scripted.remainingResponses(), 0);
});

test("A10: historical v2 keeps the baseline prompt and tool declarations", async (t) => {
  const labs = await labsDirectory(t);
  let seen:
    | { readonly prompt: string; readonly tools: readonly string[] }
    | undefined;
  const scripted = faux([
    (context: Context) => {
      const [system] = context.messages;
      seen = {
        prompt: typeof system?.content === "string" ? system.content : "",
        tools:
          system?.role === "system"
            ? (system.toolsAdded ?? []).map((tool) => tool.name)
            : [],
      };
      return fauxAssistantMessage("Started.");
    },
  ]);
  const { Sessions: SessionsClass } = await import("../src/index.ts");
  const sessions = await SessionsClass.start({
    labsDirectory: labs,
    learningDirectory: join(labs, "../learning"),
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "baseline");
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand caching.",
  });
  assert.ok(seen);
  // Plan §10 changes all sessions’ next request, not their saved bytes or probe policy.
  assert.equal(
    seen.prompt,
    withWebPrompt(await loadLearningProbePrompt(promptsDirectory))
  );
  assert.ok(!seen.prompt.includes("Saved evidence handles"));
  for (const name of [
    "probe_prepare",
    "probe_question_check",
    "probe_source_gap",
  ]) {
    assert.ok(!seen.tools.includes(name), `historical plan exposes ${name}`);
  }
  for (const name of ["probe", "ask_user_question", "probe_done"]) {
    assert.ok(seen.tools.includes(name), `historical plan lost ${name}`);
  }
  assert.equal(scripted.remainingResponses(), 0);
});

test("A11: public history, snapshot and events keep draft keys and checker packets private", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    checkStep(),
    acceptVerdict(),
    cardStep(),
  ];
  const { session, scripted } = await newSession(t, source, responses);
  await session.submit({
    action: {
      kind: "message",
      text: "I want to understand single-flight caching.",
    },
    id: "goal" as never,
  });
  const events = await settled(session);
  const view = session.view();
  assert.equal(pending(view.record).length, 1);
  const publicText = JSON.stringify({
    events,
    history: history(view.record),
    snapshot: snapshot(view),
  });
  assert.ok(!publicText.includes(explanation));
  assert.ok(!publicText.includes("You check one proposed diagnostic question"));
  assert.ok(
    !publicText.includes(
      "Names concurrent misses and the single shared read the others wait on."
    )
  );
  assert.ok(!publicText.includes('"correctValues"'));
  const sourceRead = history(view.record).find(
    (item) => item.kind === "source-read"
  );
  assert.ok(sourceRead?.kind === "source-read");
  assert.equal(sourceRead.text, guide);
  assert.equal(scripted.remainingResponses(), 0);
});

test("A7: checker capture is separate auxiliary usage on the same runtime, never a PDF reader", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const capture = await mkdtemp(resolve(".scratch/tmp/sgp-checker-capture-"));
  t.after(() => rm(capture, { force: true, recursive: true }));
  const responses = [
    readStep(sourcePath),
    prepareStep({ criteria: (handle) => [sourcedCriterion(handle)] }),
    checkStep(),
    acceptVerdict(),
    cardStep(),
  ];
  const { session } = await newSession(t, source, responses, "choice", capture);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const directory = join(capture, session.id);
  const events = (await readFile(join(directory, "events.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.equal(
    events.filter(
      (event) => event.ctx === "probe-checker" && event.note === "request start"
    ).length,
    1,
    "one auxiliary request, not one per foreground request"
  );
  assert.ok(
    events.some(
      (event) => event.ctx === "probe-checker" && event.note === "checker start"
    )
  );
  assert.ok(
    events.some(
      (event) =>
        event.ctx === "probe-checker" &&
        String(event.note).startsWith("checker end")
    )
  );
  assert.ok(
    !events.some((event) => event.ctx === "pdf-reader"),
    "the checker is not mislabeled as a PDF reader"
  );
  const checks = session
    .view()
    .record.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        entry.message.toolName === "probe_question_check"
    );
  assert.equal(checks.length, 1, "the auxiliary result is saved exactly once");
});

test("A5: the receipt fingerprint binds the graded tool/mode and ignores option order", () => {
  const probe = candidateOf("probe", {
    correctAnswer: "many",
    explanation: "e",
    options,
    question: stem,
  });
  const recall = candidateOf("recall", {
    correctAnswer: "many",
    question: stem,
  });
  const reversed = candidateOf("probe", {
    correctAnswer: "many",
    explanation: "e",
    options: [...options].reverse(),
    question: stem,
  });
  assert.ok("candidate" in probe);
  assert.ok("candidate" in recall);
  assert.ok("candidate" in reversed);
  assert.notEqual(
    candidateFingerprint(probe.candidate),
    candidateFingerprint(recall.candidate)
  );
  assert.equal(
    candidateFingerprint(probe.candidate),
    candidateFingerprint(reversed.candidate)
  );
});

test("A2: a second preparation mutation in one batch cannot overwrite the first", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    (context: Context) =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [sourcedCriterion(handleFrom(context))],
                goal: "Understand single-flight caching.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: "first" }
          ),
          fauxToolCall(
            "probe_prepare",
            {
              action: "commit",
              brief: {
                anchors: [learnerHandleFrom(context)],
                coverage: {},
                criteria: [
                  sourcedCriterion(handleFrom(context), {
                    ability: "A different second ability",
                    id: "c2",
                  }),
                ],
                goal: "Overwrite the first brief.",
              },
              predecessor: null,
              targetRevision: targetRevisionFrom(context),
            },
            { id: "second" }
          ),
        ],
        toolUse
      ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const results = view.entries.filter(
    (entry) =>
      entry.kind === "tool" && entry.message.toolName === "probe_prepare"
  );
  assert.equal(results.length, 2);
  assert.ok(results[0]?.kind === "tool" && !results[0].message.isError);
  assert.ok(results[1]?.kind === "tool" && results[1].message.isError);
  assert.match(refusalText(view, "probe_prepare")[0] ?? "", SAME_BATCH_MUTATOR);
  assert.equal(
    view.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        !entry.message.isError &&
        (entry.message.details as { kind?: string }).kind ===
          "probe-preparation"
    ).length,
    1
  );
});

test("A3: more than three spans for one criterion is refused at commit", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const responses = [
    readStep(sourcePath),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "commit",
            brief: {
              anchors: [learnerHandleFrom(context)],
              coverage: {},
              criteria: [
                sourcedCriterion(handleFrom(context), {
                  evidence: [0, 2, 4, 6].map((start) => ({
                    end: start + 2,
                    handle: handleFrom(context),
                    start,
                  })),
                }),
              ],
              goal: "Understand single-flight caching.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "prepare" }
        ),
        toolUse
      ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const refusals = refusalText(session.view().record, "probe_prepare");
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", SPAN_LIMIT);
});

test("A9 partial: a sourced commit rechecks current folder grants", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  let folders: ReturnType<typeof memoryFolders> | undefined;
  const responses = [
    readStep(sourcePath),
    async (context: Context) => {
      await folders?.write({ folders: [] });
      return fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "commit",
            brief: {
              anchors: [learnerHandleFrom(context)],
              coverage: {},
              criteria: [sourcedCriterion(handleFrom(context))],
              goal: "Understand single-flight caching.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "prepare" }
        ),
        toolUse
      );
    },
    fauxAssistantMessage("Stopped."),
  ];
  const created = await newSession(t, source, responses);
  ({ folders } = created);
  await send(created.session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = created.session.view().record;
  const refusals = refusalText(view, "probe_prepare");
  assert.equal(refusals.length, 1);
  assert.match(refusals[0] ?? "", OUTSIDE_FOLDERS);
  assert.equal(
    view.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        (entry.message.details as { kind?: string }).kind ===
          "probe-preparation"
    ).length,
    0
  );
});
