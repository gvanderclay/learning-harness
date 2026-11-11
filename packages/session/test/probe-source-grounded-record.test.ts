import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux, type ModelRuntime } from "@learning-harness/models";
import {
  consentFor,
  decodeFile,
  repair,
  type SessionId,
  savedGaps,
  savedPreparations,
  savedReceipts,
} from "@learning-harness/record";
import { memoryFolders } from "@learning-harness/sources";
import { Sessions } from "../src/index.ts";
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
import {
  labsDirectory,
  pending,
  promptsDirectory,
  send,
  sessionFile,
} from "./support.ts";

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

// --- Frozen pre-change gap records (Stage 2 repair) -----------------------------------------
// Path-normalized pre-change captures, not byte-identical copies of the capture files: they
// were produced from a9527f1 by a one-off faux helper before the gap presentation revision
// existed, and only the synthetic source path is neutralized to /synthetic/legacy-guide.
// Every face, option label and order, key, question id, answer and timestamp below is the
// prior copy, never rebuilt by the current builder.
type JsonObject = Record<string, unknown>;

const LEGACY_STEM = `I found no usable material for: ${scope}. How should I proceed?`;
const LEGACY_OPTIONS = [
  { label: "I've added material — look again", value: "look-again" },
  {
    label: "Use general practice for this scope, without source support",
    value: "general-practice",
  },
  { label: "Narrow or change the goal", value: "narrow-or-stop" },
  { label: "Stop here", value: "stop" },
];
const LEGACY_PENDING_QUESTION_ID = '["turn:goal:5",0]';
const LEGACY_PENDING_ASKED_AT = 1_794_423_177_735;
const LEGACY_ANSWERED_ASKED_AT = 1_794_423_177_863;
const LEGACY_ANSWERED_AT = 1_794_423_177_887;
const LEGACY_PENDING_IDS = [
  "input:goal",
  "turn:goal:1",
  "turn:goal:2",
  "turn:goal:3",
  "turn:goal:4",
  "turn:goal:5",
];
const LEGACY_ANSWERED_IDS = [
  ...LEGACY_PENDING_IDS,
  "answer:answer",
  "turn:answer:1",
];

const LEGACY_PENDING_JSON = String.raw`{
  "commands": [
    {
      "fingerprint": "{\"kind\":\"message\",\"text\":\"A shared in-flight operation lets later callers wait for one result.\"}",
      "receipt": {
        "id": "goal",
        "revision": 2,
        "turn": "turn:goal"
      }
    }
  ],
  "createdAt": 1794423177633,
  "createId": "legacy-gap-pending",
  "entries": [
    {
      "id": "input:goal",
      "kind": "user",
      "message": {
        "content": "A shared in-flight operation lets later callers wait for one result.",
        "role": "user",
        "timestamp": 1794423177650
      },
      "origin": "learner"
    },
    {
      "id": "turn:goal:1",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "toolCall",
            "id": "read",
            "name": "read",
            "arguments": {
              "path": "/synthetic/legacy-guide/guide.md"
            }
          }
        ],
        "api": "faux:1794423177611:zfhde1en71",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 7704,
          "output": 37,
          "cacheRead": 0,
          "cacheWrite": 7704,
          "totalTokens": 15445,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "toolUse",
        "timestamp": 1794423177611,
        "thinkingLevel": "off"
      },
      "questions": [],
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:2",
      "kind": "tool",
      "message": {
        "role": "toolResult",
        "toolCallId": "read",
        "toolName": "read",
        "content": [
          {
            "text": "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n",
            "type": "text"
          }
        ],
        "details": {
          "ok": true,
          "provenance": {
            "body": {
              "end": 100,
              "start": 0
            },
            "canonicalPath": "/synthetic/legacy-guide/guide.md",
            "lineEnd": 2,
            "lineStart": 1,
            "snapshotHash": "f67b09521a0a72843b6287218d0411bbae2703d55f34cb58b5e0258f9c933e8f",
            "totalLines": 2,
            "truncated": false
          },
          "source": {
            "target": "/synthetic/legacy-guide/guide.md",
            "text": "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n",
            "tool": "read"
          }
        },
        "isError": false,
        "durationMs": 3,
        "timestamp": 1794423177685
      },
      "source": {
        "assistantId": "turn:goal:1",
        "ordinal": 0
      },
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:3",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "toolCall",
            "id": "gap",
            "name": "probe_prepare",
            "arguments": {
              "action": "report_gap",
              "note": "The saved note covers single-flight mechanics, not this scope.",
              "priorAnchors": [
                "s1"
              ],
              "scope": "shared work without source support",
              "targetRevision": 1
            }
          }
        ],
        "api": "faux:1794423177611:zfhde1en71",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 2362,
          "output": 49,
          "cacheRead": 5460,
          "cacheWrite": 2363,
          "totalTokens": 10234,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "toolUse",
        "timestamp": 1794423177705,
        "durationMs": 1,
        "thinkingLevel": "off"
      },
      "questions": [],
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:4",
      "kind": "tool",
      "message": {
        "role": "toolResult",
        "toolCallId": "gap",
        "toolName": "probe_prepare",
        "content": [
          {
            "text": "Gap probe-gap:turn:goal:3:0 recorded for \"shared work without source support\". It is not readiness and grants no consent.",
            "type": "text"
          }
        ],
        "details": {
          "gap": {
            "at": 1794423177722,
            "criterionIds": [],
            "id": "probe-gap:turn:goal:3:0",
            "note": "The saved note covers single-flight mechanics, not this scope.",
            "priorAnchors": [
              "turn:goal:2"
            ],
            "scope": "shared work without source support",
            "targetRevision": 1
          },
          "kind": "probe-gap",
          "ok": true
        },
        "isError": false,
        "durationMs": 1,
        "timestamp": 1794423177722
      },
      "source": {
        "assistantId": "turn:goal:3",
        "ordinal": 0
      },
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:5",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "toolCall",
            "id": "gap-card",
            "name": "probe_source_gap",
            "arguments": {
              "gapId": "probe-gap:turn:goal:3:0",
              "targetRevision": 1
            }
          }
        ],
        "api": "faux:1794423177611:zfhde1en71",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 89,
          "output": 18,
          "cacheRead": 7822,
          "cacheWrite": 89,
          "totalTokens": 8018,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "toolUse",
        "timestamp": 1794423177735,
        "durationMs": 0,
        "thinkingLevel": "off"
      },
      "questions": [
        {
          "askedAt": 1794423177735,
          "face": {
            "kind": "ask",
            "multiSelect": false,
            "options": [
              {
                "label": "I've added material — look again",
                "value": "look-again"
              },
              {
                "label": "Use general practice for this scope, without source support",
                "value": "general-practice"
              },
              {
                "label": "Narrow or change the goal",
                "value": "narrow-or-stop"
              },
              {
                "label": "Stop here",
                "value": "stop"
              }
            ],
            "text": "I found no usable material for: shared work without source support. How should I proceed?"
          },
          "id": "[\"turn:goal:5\",0]",
          "key": {
            "kind": "ask"
          },
          "source": {
            "assistantId": "turn:goal:5",
            "ordinal": 0
          }
        }
      ],
      "turn": "turn:goal"
    }
  ],
  "id": "learning_8813c1f9670632361e566cf461025bf9",
  "kind": "learning",
  "mechanics": "choice",
  "probePolicy": {
    "kind": "source-grounded",
    "version": 1
  },
  "revision": 8,
  "turn": {
    "id": "turn:goal",
    "kind": "settled",
    "outcome": "complete"
  },
  "updatedAt": 1794423177750,
  "version": 2
}`;

const LEGACY_ANSWERED_JSON = String.raw`{
  "commands": [
    {
      "fingerprint": "{\"kind\":\"message\",\"text\":\"A shared in-flight operation lets later callers wait for one result.\"}",
      "receipt": {
        "id": "goal",
        "revision": 2,
        "turn": "turn:goal"
      }
    },
    {
      "fingerprint": "{\"answer\":{\"kind\":\"submit\",\"values\":[\"general-practice\"]},\"kind\":\"answer\",\"question\":\"[\\\"turn:goal:5\\\",0]\"}",
      "receipt": {
        "id": "answer",
        "revision": 9,
        "turn": "turn:answer"
      }
    }
  ],
  "createdAt": 1794423177783,
  "createId": "legacy-gap-answered",
  "entries": [
    {
      "id": "input:goal",
      "kind": "user",
      "message": {
        "content": "A shared in-flight operation lets later callers wait for one result.",
        "role": "user",
        "timestamp": 1794423177793
      },
      "origin": "learner"
    },
    {
      "id": "turn:goal:1",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "toolCall",
            "id": "read",
            "name": "read",
            "arguments": {
              "path": "/synthetic/legacy-guide/guide.md"
            }
          }
        ],
        "api": "faux:1794423177765:f0crhs0lt8j",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 7704,
          "output": 37,
          "cacheRead": 0,
          "cacheWrite": 7704,
          "totalTokens": 15445,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "toolUse",
        "timestamp": 1794423177765,
        "thinkingLevel": "off"
      },
      "questions": [],
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:2",
      "kind": "tool",
      "message": {
        "role": "toolResult",
        "toolCallId": "read",
        "toolName": "read",
        "content": [
          {
            "text": "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n",
            "type": "text"
          }
        ],
        "details": {
          "ok": true,
          "provenance": {
            "body": {
              "end": 100,
              "start": 0
            },
            "canonicalPath": "/synthetic/legacy-guide/guide.md",
            "lineEnd": 2,
            "lineStart": 1,
            "snapshotHash": "f67b09521a0a72843b6287218d0411bbae2703d55f34cb58b5e0258f9c933e8f",
            "totalLines": 2,
            "truncated": false
          },
          "source": {
            "target": "/synthetic/legacy-guide/guide.md",
            "text": "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n",
            "tool": "read"
          }
        },
        "isError": false,
        "durationMs": 3,
        "timestamp": 1794423177821
      },
      "source": {
        "assistantId": "turn:goal:1",
        "ordinal": 0
      },
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:3",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "toolCall",
            "id": "gap",
            "name": "probe_prepare",
            "arguments": {
              "action": "report_gap",
              "note": "The saved note covers single-flight mechanics, not this scope.",
              "priorAnchors": [
                "s1"
              ],
              "scope": "shared work without source support",
              "targetRevision": 1
            }
          }
        ],
        "api": "faux:1794423177765:f0crhs0lt8j",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 2362,
          "output": 49,
          "cacheRead": 5460,
          "cacheWrite": 2363,
          "totalTokens": 10234,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "toolUse",
        "timestamp": 1794423177835,
        "durationMs": 0,
        "thinkingLevel": "off"
      },
      "questions": [],
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:4",
      "kind": "tool",
      "message": {
        "role": "toolResult",
        "toolCallId": "gap",
        "toolName": "probe_prepare",
        "content": [
          {
            "text": "Gap probe-gap:turn:goal:3:0 recorded for \"shared work without source support\". It is not readiness and grants no consent.",
            "type": "text"
          }
        ],
        "details": {
          "gap": {
            "at": 1794423177848,
            "criterionIds": [],
            "id": "probe-gap:turn:goal:3:0",
            "note": "The saved note covers single-flight mechanics, not this scope.",
            "priorAnchors": [
              "turn:goal:2"
            ],
            "scope": "shared work without source support",
            "targetRevision": 1
          },
          "kind": "probe-gap",
          "ok": true
        },
        "isError": false,
        "durationMs": 0,
        "timestamp": 1794423177848
      },
      "source": {
        "assistantId": "turn:goal:3",
        "ordinal": 0
      },
      "turn": "turn:goal"
    },
    {
      "id": "turn:goal:5",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "toolCall",
            "id": "gap-card",
            "name": "probe_source_gap",
            "arguments": {
              "gapId": "probe-gap:turn:goal:3:0",
              "targetRevision": 1
            }
          }
        ],
        "api": "faux:1794423177765:f0crhs0lt8j",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 89,
          "output": 18,
          "cacheRead": 7822,
          "cacheWrite": 89,
          "totalTokens": 8018,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "toolUse",
        "timestamp": 1794423177863,
        "durationMs": 0,
        "thinkingLevel": "off"
      },
      "questions": [
        {
          "askedAt": 1794423177863,
          "face": {
            "kind": "ask",
            "multiSelect": false,
            "options": [
              {
                "label": "I've added material — look again",
                "value": "look-again"
              },
              {
                "label": "Use general practice for this scope, without source support",
                "value": "general-practice"
              },
              {
                "label": "Narrow or change the goal",
                "value": "narrow-or-stop"
              },
              {
                "label": "Stop here",
                "value": "stop"
              }
            ],
            "text": "I found no usable material for: shared work without source support. How should I proceed?"
          },
          "id": "[\"turn:goal:5\",0]",
          "key": {
            "kind": "ask"
          },
          "source": {
            "assistantId": "turn:goal:5",
            "ordinal": 0
          }
        }
      ],
      "turn": "turn:goal"
    },
    {
      "id": "answer:answer",
      "kind": "tool",
      "message": {
        "content": [
          {
            "text": "{\"kind\":\"ask\",\"answers\":[{\"index\":2,\"label\":\"Use general practice for this scope, without source support\"}]}",
            "type": "text"
          }
        ],
        "details": {
          "answer": {
            "answeredAt": 1794423177887,
            "dontKnow": false,
            "answers": [
              {
                "index": 2,
                "label": "Use general practice for this scope, without source support"
              }
            ],
            "kind": "ask",
            "values": [
              "general-practice"
            ]
          },
          "kind": "learner-answer",
          "question": "[\"turn:goal:5\",0]"
        },
        "isError": false,
        "role": "toolResult",
        "timestamp": 1794423177887,
        "toolCallId": "gap-card",
        "toolName": "probe_source_gap"
      },
      "source": {
        "assistantId": "turn:goal:5",
        "ordinal": 0
      },
      "turn": "turn:goal"
    },
    {
      "id": "turn:answer:1",
      "kind": "assistant",
      "message": {
        "role": "assistant",
        "content": [
          {
            "type": "text",
            "text": "Recorded."
          }
        ],
        "api": "faux:1794423177765:f0crhs0lt8j",
        "provider": "faux",
        "model": "faux-1",
        "usage": {
          "input": 2484,
          "output": 3,
          "cacheRead": 5509,
          "cacheWrite": 2484,
          "totalTokens": 10480,
          "cost": {
            "input": 0,
            "output": 0,
            "cacheRead": 0,
            "cacheWrite": 0,
            "total": 0
          }
        },
        "stopReason": "stop",
        "timestamp": 1794423177765,
        "thinkingLevel": "off"
      },
      "questions": [],
      "turn": "turn:answer"
    }
  ],
  "id": "learning_9ca2a17f3ad10a3996efd562f57e9873",
  "kind": "learning",
  "mechanics": "choice",
  "probePolicy": {
    "kind": "source-grounded",
    "version": 1
  },
  "revision": 11,
  "turn": {
    "id": "turn:answer",
    "kind": "settled",
    "outcome": "complete"
  },
  "updatedAt": 1794423177914,
  "version": 2
}`;

function frozen(text: string): JsonObject {
  return JSON.parse(text) as JsonObject;
}

function entriesOf(file: JsonObject): JsonObject[] {
  return file.entries as JsonObject[];
}

function detailsOf(entry: JsonObject): JsonObject {
  return (entry.message as JsonObject).details as JsonObject;
}

function questionsOf(entry: JsonObject): JsonObject[] {
  return entry.questions as JsonObject[];
}

function callsOf(entry: JsonObject): JsonObject[] {
  return ((entry.message as JsonObject).content as JsonObject[]).filter(
    (block) => block.type === "toolCall"
  );
}

function gapToolEntry(file: JsonObject): JsonObject {
  const entry = entriesOf(file).find(
    (item) => item.kind === "tool" && detailsOf(item).kind === "probe-gap"
  );
  assert.ok(entry, "the frozen record saves the gap report");
  return entry;
}

function gapOf(file: JsonObject): JsonObject {
  return detailsOf(gapToolEntry(file)).gap as JsonObject;
}

function gapCardEntry(file: JsonObject): JsonObject {
  const entry = entriesOf(file).find(
    (item) => item.kind === "assistant" && questionsOf(item).length > 0
  );
  assert.ok(entry, "the frozen record saves the gap card");
  return entry;
}

function gapCardOf(file: JsonObject): JsonObject {
  const [card] = questionsOf(gapCardEntry(file));
  assert.ok(card, "the frozen record saves the gap card");
  return card;
}

async function privatePdf(t: TestContext) {
  const root = await mkdtemp(join(resolve(".scratch/tmp"), "legacy-private-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  return {
    modelDirectory: join(root, "pdf-models"),
    storeDirectory: join(root, "pdf-store"),
  };
}

function counted(runtime: ModelRuntime, onRequest: () => void): ModelRuntime {
  return {
    model: runtime.model,
    stream: (model, context, options) => {
      onRequest();
      return runtime.stream(model, context, options);
    },
    thinking: runtime.thinking,
  };
}

async function writeFrozen(labs: string, file: JsonObject): Promise<SessionId> {
  const id = file.id as SessionId;
  await mkdir(join(labs, ".learning-harness", "sessions"), {
    recursive: true,
  });
  await writeFile(sessionFile(labs, id), JSON.stringify(file));
  return id;
}

async function startFrozen(
  t: TestContext,
  labs: string,
  runtime: ModelRuntime
) {
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: runtime,
    pdf: await privatePdf(t),
    promptsDirectory,
    sources: { folders: memoryFolders(), protectedRoots: [] },
  });
  t.after(() => sessions.close());
  return sessions;
}

function assertLegacyFace(question: JsonObject): void {
  assert.deepEqual(question.face, {
    kind: "ask",
    multiSelect: false,
    options: LEGACY_OPTIONS,
    text: LEGACY_STEM,
  });
  assert.deepEqual(question.key, { kind: "ask" });
  assert.equal(question.id, LEGACY_PENDING_QUESTION_ID);
  assert.deepEqual(question.source, {
    assistantId: "turn:goal:5",
    ordinal: 0,
  });
}

test("legacy gap control: the frozen pending card decodes and repairs unchanged", () => {
  const file = decodeFile(frozen(LEGACY_PENDING_JSON));
  const first = repair(file, Date.now());
  assert.deepEqual(first.report, {
    addedHandoff: false,
    interrupted: [],
    reposed: [],
  });
  assert.deepEqual(first.next.entries, file.entries);
  assert.deepEqual(
    first.next.entries.map((entry) => entry.id),
    LEGACY_PENDING_IDS
  );
  const second = repair(first.next, Date.now());
  assert.deepEqual(second.report, {
    addedHandoff: false,
    interrupted: [],
    reposed: [],
  });
  assert.deepEqual(second.next.entries, file.entries);

  const gaps = savedGaps(file.entries);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0]?.scope, scope);
  assert.equal(gaps[0]?.targetRevision, 1);
  assert.equal(
    "presentationRevision" in (gaps[0] ?? {}),
    false,
    "the frozen report carries no presentation revision"
  );
  const [card] = file.entries.flatMap((entry) =>
    entry.kind === "assistant" ? entry.questions : []
  );
  assert.ok(card);
  assertLegacyFace(card as unknown as JsonObject);
  assert.equal(card.askedAt, LEGACY_PENDING_ASKED_AT);
});

test("legacy gap control: the frozen answered card cold-replays twice with no provider request", async (t) => {
  const labs = await labsDirectory(t);
  const id = await writeFrozen(labs, frozen(LEGACY_ANSWERED_JSON));
  let requests = 0;
  const onRequest = () => {
    requests += 1;
  };
  const snapshots: unknown[][] = [];
  const coldOpen = async () => {
    const scripted = faux([]);
    const sessions = await startFrozen(
      t,
      labs,
      counted(scripted.runtime, onRequest)
    );
    const { record } = (await sessions.open(id)).view();
    snapshots.push([...record.entries]);
    assert.deepEqual(
      record.entries.map((entry) => entry.id),
      LEGACY_ANSWERED_IDS
    );
    assert.deepEqual(record.turn, {
      id: "turn:answer",
      kind: "settled",
      outcome: "complete",
    });
    assert.equal(record.questions.length, 1);
    const [state] = record.questions;
    assert.ok(state?.kind === "answered");
    assert.equal(state.entry.askedAt, LEGACY_ANSWERED_ASKED_AT);
    assertLegacyFace(state.entry as unknown as JsonObject);
    assert.deepEqual(state.answer, {
      answeredAt: LEGACY_ANSWERED_AT,
      answers: [
        {
          index: 2,
          label: "Use general practice for this scope, without source support",
        },
      ],
      dontKnow: false,
      kind: "ask",
      values: ["general-practice"],
    });
    assert.equal(
      consentFor(record.entries, 1, scope),
      true,
      "the exact saved legacy answer still consents"
    );
    await sessions.close();
  };
  await coldOpen();
  await coldOpen();
  assert.equal(requests, 0, "opening a saved record never asks a provider");
  assert.deepEqual(snapshots[1], snapshots[0], "both reopens read one record");
});

test("legacy gap control: answering the frozen pending card authorizes one unsourced card", async (t) => {
  const labs = await labsDirectory(t);
  const id = await writeFrozen(labs, frozen(LEGACY_PENDING_JSON));
  let requests = 0;
  const scripted = faux([
    prepareUnsourcedStep,
    checkUnsourcedStep,
    accepted,
    cardStep,
  ] as never);
  const runtime = counted(scripted.runtime, () => {
    requests += 1;
  });
  const coldCheck = async () => {
    const cold = await startFrozen(t, labs, runtime);
    const { record } = (await cold.open(id)).view();
    assert.equal(requests, 0, "a cold open asks no provider");
    assert.deepEqual(
      record.entries.map((entry) => entry.id),
      LEGACY_PENDING_IDS
    );
    await cold.close();
  };
  await coldCheck();
  await coldCheck();
  const sessions = await startFrozen(t, labs, runtime);
  const session = await sessions.open(id);
  const { record: frozenRecord } = session.view();
  const [open] = pending(frozenRecord);
  assert.ok(open);
  await send(session, "legacy-answer", {
    answer: {
      confidence: 60,
      kind: "submit",
      values: ["general-practice"],
    },
    kind: "answer",
    question: open,
  });
  const after = session.view().record;
  assert.deepEqual(
    after.entries.slice(0, frozenRecord.entries.length),
    frozenRecord.entries,
    "the frozen transcript prefix is not rewritten"
  );
  const preparations = savedPreparations(after.entries);
  assert.equal(preparations.length, 1);
  assert.equal(preparations[0]?.criteria[0]?.mode, "consented-unsourced");
  assert.equal(preparations[0]?.criteria[0]?.consentScope, scope);
  assert.equal(savedReceipts(after.entries).length, 1);
  assert.equal(
    consentFor(after.entries, 1, scope),
    true,
    "later preparation, checker and card saves keep the consent"
  );
  const answered = after.questions.find((state) => state.kind === "answered");
  assert.ok(answered?.kind === "answered");
  assertLegacyFace(answered.entry as unknown as JsonObject);
  assert.ok(answered.answer.kind === "ask");
  assert.deepEqual(answered.answer.values, ["general-practice"]);
  const published = after.questions.find((state) => state.kind === "pending");
  assert.ok(published?.kind === "pending");
  assert.equal(published.entry.face.kind, "probe");
  assert.equal(
    scripted.remainingResponses(),
    0,
    "one commit, one empty-support checker and one publication were requested"
  );
});

test("legacy gap control: the frozen answered card still authorizes one unsourced card after reopening", async (t) => {
  const labs = await labsDirectory(t);
  const id = await writeFrozen(labs, frozen(LEGACY_ANSWERED_JSON));
  const scripted = faux([
    prepareUnsourcedStep,
    checkUnsourcedStep,
    accepted,
    cardStep,
  ] as never);
  const sessions = await startFrozen(t, labs, scripted.runtime);
  const session = await sessions.open(id);
  const frozenRecord = session.view().record;
  assert.equal(consentFor(frozenRecord.entries, 1, scope), true);
  await send(session, "continue-after-reopen", {
    kind: "message",
    text: "Continue with the plan.",
  });
  const after = session.view().record;
  assert.deepEqual(
    after.entries.slice(0, frozenRecord.entries.length),
    frozenRecord.entries,
    "reopening and continuing does not rewrite the saved answer or faces"
  );
  const preparations = savedPreparations(after.entries);
  assert.equal(preparations.length, 1);
  assert.equal(preparations[0]?.criteria[0]?.mode, "consented-unsourced");
  assert.equal(savedReceipts(after.entries).length, 1);
  const answered = after.questions.find((state) => state.kind === "answered");
  assert.ok(answered?.kind === "answered");
  assertLegacyFace(answered.entry as unknown as JsonObject);
  assert.equal(
    after.questions.filter((state) => state.kind === "pending").length,
    1
  );
  assert.equal(scripted.remainingResponses(), 0);
});

const INCONSISTENT = /inconsistent|malformed/u;

function mutatedCard(mutate: (question: JsonObject) => void): JsonObject {
  const file = frozen(LEGACY_PENDING_JSON);
  const card = gapCardOf(file);
  mutate(card.face as JsonObject);
  return file;
}

test("gap presentation control: forged faces, crossed or unknown revisions and copied asks confer no authority", () => {
  assert.doesNotThrow(() => decodeFile(frozen(LEGACY_PENDING_JSON)));
  assert.doesNotThrow(() => decodeFile(frozen(LEGACY_ANSWERED_JSON)));

  // A revision-2 report cannot wear the legacy face, and a legacy report cannot wear the new one.
  {
    const crossed = frozen(LEGACY_PENDING_JSON);
    gapOf(crossed).presentationRevision = 2;
    assert.throws(() => decodeFile(crossed), INCONSISTENT);
  }
  for (const value of [3, null, "2", 0]) {
    const file = frozen(LEGACY_PENDING_JSON);
    gapOf(file).presentationRevision = value;
    assert.throws(
      () => decodeFile(file),
      INCONSISTENT,
      `revision ${JSON.stringify(value)} must not fall back to a known face`
    );
  }
  // A malformed report without a card confers no authority and reposes nothing.
  {
    const file = frozen(LEGACY_PENDING_JSON);
    gapOf(file).presentationRevision = 3;
    gapCardEntry(file).questions = [];
    const decoded = decodeFile(file);
    assert.equal(savedGaps(decoded.entries).length, 0);
    assert.equal(consentFor(decoded.entries, 1, scope), false);
    const repaired = repair(decoded, Date.now());
    assert.deepEqual(repaired.report.reposed, []);
    assert.deepEqual(repaired.report.interrupted, [
      { assistantId: "turn:goal:5", ordinal: 0 },
    ]);
  }

  // Noncanonical stem, labels, option order, multiselect or key do not decode as the card.
  const faceMutations: ((face: JsonObject) => void)[] = [
    (face) => {
      face.text =
        "I haven't prepared source support for: shared work without source support. How should I proceed?";
    },
    (face) => {
      face.text =
        "I found no usable material for: another scope. How should I proceed?";
    },
    (face) => {
      const [first] = face.options as JsonObject[];
      assert.ok(first);
      first.label = "Look again";
    },
    (face) => {
      face.options = [...(face.options as JsonObject[])].reverse();
    },
    (face) => {
      face.multiSelect = true;
    },
  ];
  for (const mutate of faceMutations) {
    assert.throws(() => decodeFile(mutatedCard(mutate)), INCONSISTENT);
  }
  {
    const keyed = frozen(LEGACY_PENDING_JSON);
    gapCardOf(keyed).key = { kind: "ask", note: "extra" };
    assert.throws(() => decodeFile(keyed), INCONSISTENT);
  }

  // Wrong gap identity, scope, target or call target cannot authorize the saved face.
  for (const mutate of [
    (gap: JsonObject) => {
      gap.scope = "another uncovered scope";
    },
    (gap: JsonObject) => {
      gap.targetRevision = 2;
    },
    (gap: JsonObject) => {
      gap.id = "probe-gap:forged:0";
    },
  ]) {
    const file = frozen(LEGACY_PENDING_JSON);
    mutate(gapOf(file));
    assert.throws(() => decodeFile(file), INCONSISTENT);
  }
  {
    const file = frozen(LEGACY_PENDING_JSON);
    const [call] = callsOf(gapCardEntry(file));
    assert.ok(call);
    call.arguments = {
      gapId: "probe-gap:turn:goal:3:0",
      targetRevision: 2,
    };
    assert.throws(() => decodeFile(file), INCONSISTENT);
  }

  // A copied ordinary ask with the same face and text is not the gap occurrence.
  {
    const file = frozen(LEGACY_ANSWERED_JSON);
    const cardEntry = gapCardEntry(file);
    const [call] = callsOf(cardEntry);
    assert.ok(call);
    call.name = "ask_user_question";
    call.arguments = { options: LEGACY_OPTIONS, question: LEGACY_STEM };
    const answerResult = entriesOf(file).find(
      (entry) => entry.kind === "tool" && entry.id === "answer:answer"
    );
    assert.ok(answerResult);
    (answerResult.message as JsonObject).toolName = "ask_user_question";
    const decoded = decodeFile(file);
    assert.equal(
      consentFor(decoded.entries, 1, scope),
      false,
      "consent follows the owning source-gap occurrence, not the question text"
    );
  }
});
