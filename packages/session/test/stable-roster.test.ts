import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  currentTarget,
  savedPreparations,
  savedReceipts,
} from "@learning-harness/record";
import { stallOf } from "../src/stall.ts";
import { groundedProbeResponse } from "./helpers/grounded-probe.ts";
import {
  handleFrom,
  handleFromMessages,
  learnerHandleFrom,
  probeSession,
  sourceFolder,
  targetRevisionFrom,
  targetRevisionFromMessages,
} from "./helpers/probe.ts";
import {
  askArgs,
  assessment,
  pending,
  probeArgs,
  send,
  settled,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const goal = "Understand single-flight caching.";
const refusal = (revision: number) =>
  `No diagnostic brief is accepted for target revision ${revision}. Commit one with probe_prepare first.`;
const baseRoster = ["ask_user_question", "probe_prepare", "probe_source_gap"];
const sourceRoster = [
  "read",
  "ls",
  "find",
  "grep",
  "pdf",
  "web_search",
  "web_fetch",
];

function tools(context: Context) {
  const system = context.messages.find((message) => message.role === "system");
  return (
    context.tools ??
    (system?.role === "system" ? (system.toolsAdded ?? []) : [])
  );
}
function call(name: string, args: object, id = name) {
  return fauxAssistantMessage(
    fauxToolCall(name, args as never, { id }),
    toolUse
  );
}
const pause = () => call("ask_user_question", askArgs);
function draft(context: Context, stamped: boolean, predecessor: string | null) {
  const handle = stamped ? handleFromMessages(context) : handleFrom(context);
  return {
    action: "commit",
    brief: {
      anchors: [
        stamped
          ? handleFromMessages(context, "learner")
          : learnerHandleFrom(context),
      ],
      coverage: {},
      criteria: [
        {
          ability: "Explain a shared read",
          evidence: [{ handle, lineEnd: 1, lineStart: 1 }],
          expectation: "Waiters share one read.",
          id: "flight",
          mode: "sourced",
        },
      ],
      goal,
    },
    predecessor,
    targetRevision: stamped
      ? targetRevisionFromMessages(context)
      : targetRevisionFrom(context),
  };
}

function preBriefArgs(name: string): object {
  if (name === "probe") {
    return { ...probeArgs, supportReceipt: "invented" };
  }
  if (name === "recall") {
    return {
      correctAnswer: "One shared read.",
      question: probeArgs.question,
      supportReceipt: "invented",
    };
  }
  if (name === "probe_question_check") {
    return {
      ...probeArgs,
      briefId: "current",
      criterionId: "flight",
      targetRevision: 1,
      tool: "probe",
    };
  }
  return {
    assessment,
    completion: {
      briefId: "current",
      kind: "partial",
      omittedCriteria: [],
      strands: [
        { ceiling: [], criterionId: "flight", floor: [], strandIndex: 0 },
      ],
      targetRevision: 1,
      version: 1,
    },
  };
}

for (const name of [
  "probe",
  "recall",
  "probe_question_check",
  "probe_finish_choice",
  "probe_done",
]) {
  test(`stamped pre-brief ${name} refuses without a card, receipt or phase end`, async (t) => {
    const source = await sourceFolder(t);
    const args = preBriefArgs(name);
    const started = await probeSession(t, {
      contextLayout: "event-anchored",
      mechanics: name === "recall" ? "recall" : "choice",
      responses: [call(name, args), pause()],
      sources: source,
    });
    await send(started.session, "goal", { kind: "message", text: goal });
    const view = started.session.view().record;
    const results = view.entries.filter((entry) => entry.kind === "tool");
    assert.equal(results.length, 1);
    const [result] = results;
    assert.ok(result?.kind === "tool");
    assert.equal(result.message.isError, true);
    assert.deepEqual(result.message.content, [
      { text: refusal(1), type: "text" },
    ]);
    assert.equal(savedReceipts(view.entries).length, 0);
    assert.equal(savedPreparations(view.entries).length, 0);
    assert.equal(
      view.questions.length,
      1,
      "only the later clarification is saved"
    );
    assert.equal(view.questions[0]?.entry.face.kind, "ask");
    assert.equal(view.phaseEvents.length, 0);
    assert.equal(
      started.scripted.remainingResponses(),
      0,
      "the same turn continued to clarification"
    );
  });
}

test("a made-up pre-brief receipt is refused; repeated gated calls consume no stall or retry allowance", async (t) => {
  const source = await sourceFolder(t);
  const started = await probeSession(t, {
    contextLayout: "event-anchored",
    responses: [
      ...Array.from({ length: 5 }, (_, n) =>
        call("probe", { ...probeArgs, supportReceipt: "invented" }, `try-${n}`)
      ),
      fauxAssistantMessage(""),
      pause(),
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: goal });
  const view = started.session.view().record;
  const results = view.entries.filter((entry) => entry.kind === "tool");
  assert.equal(results.length, 5);
  for (const entry of results) {
    assert.equal(entry.message.isError, true);
    assert.deepEqual(entry.message.content, [
      { text: refusal(1), type: "text" },
    ]);
  }
  assert.equal(savedReceipts(view.entries).length, 0);
  assert.equal(view.phaseEvents.length, 0);
  assert.equal(view.questions.length, 1);
  assert.equal(pending(view).length, 1);
  assert.equal(
    view.entries.filter(
      (entry) => entry.kind === "user" && entry.origin === "nudge"
    ).length,
    1,
    "only the subsequent empty reply consumes a nudge"
  );
  const emptyAt = view.entries.findIndex(
    (entry) =>
      entry.kind === "assistant" &&
      entry.message.stopReason === "stop" &&
      entry.message.content.every(
        (block) => block.type === "text" && block.text === ""
      )
  );
  assert.ok(emptyAt > 0);
  assert.deepEqual(
    stallOf("probe", {
      ...view,
      entries: view.entries.slice(0, emptyAt + 1),
      questions: [],
    }),
    { reason: "probe-unprepared", silent: true }
  );
  assert.equal(started.scripted.remainingResponses(), 0);
});

for (const name of ["probe", "probe_finish_choice"]) {
  for (const reopen of ["none", "same-batch", "earlier-batch"]) {
    test(`stamped closing ${name} keeps the terminating post-conclusion refusal (reopen: ${reopen})`, async (t) => {
      const source = await sourceFolder(t);
      const grounded = groundedProbeResponse({
        ability: "Explain a shared read",
        assessment,
        completion: "saved-bounds",
        expectation: "Waiters share one read.",
        goal,
        guidance: {
          file: "guide.md",
          kind: "file",
          quote: "later readers wait for that read.",
        },
        questions: [
          { ...probeArgs, stem: probeArgs.question },
          { ...probeArgs, stem: "Which read do later callers wait for?" },
        ],
      });
      let closingRequests = 0;
      const respond = (context: Context) => {
        if (tools(context).some((tool) => tool.name === "plan_init")) {
          return fauxAssistantMessage("Let's plan from your starting point.");
        }
        const concluded = context.messages.some(
          (message) =>
            message.role === "toolResult" &&
            message.toolName === "probe_done" &&
            (message.details as { ok?: boolean } | undefined)?.ok === true
        );
        if (!concluded) {
          return grounded(context);
        }
        closingRequests += 1;
        const question = fauxToolCall(name, preBriefArgs(name) as never, {
          id: `closing-${closingRequests}`,
        });
        if (reopen !== "none" && closingRequests === 1) {
          const target = fauxToolCall("probe_prepare", {
            action: "reopen",
            anchor: handleFromMessages(context, "learner"),
            goal: "Understand cache expiry.",
            targetRevision: 1,
          });
          return fauxAssistantMessage(
            reopen === "same-batch" ? [target, question] : [target],
            toolUse
          );
        }
        return closingRequests <= (reopen === "none" ? 1 : 2)
          ? fauxAssistantMessage(question, toolUse)
          : fauxAssistantMessage("Your starting point is saved.");
      };
      const started = await probeSession(t, {
        contextLayout: "event-anchored",
        responses: Array.from({ length: 24 }, () => respond),
        sources: source,
      });
      await send(started.session, "goal", { kind: "message", text: goal });
      for (const [index, dontKnow] of [false, true].entries()) {
        const [question] = pending(started.session.view().record);
        assert.ok(question);
        // biome-ignore lint/performance/noAwaitInLoops: each answer needs the preceding saved card.
        await send(started.session, `answer-${index}`, {
          answer: dontKnow
            ? { dontKnow: true, kind: "submit", values: [] }
            : { kind: "submit", values: ["many"] },
          kind: "answer",
          question,
        });
      }
      await settled(started.session);
      const view = started.session.view().record;
      assert.equal(
        view.phaseEvents.length,
        1,
        "probe_done saved the conclusion"
      );
      assert.equal(
        currentTarget(view.entries).revision,
        reopen === "none" ? 1 : 2
      );
      const refused = view.entries.filter(
        (entry) =>
          entry.kind === "tool" &&
          entry.message.toolCallId.startsWith("closing-")
      );
      assert.equal(refused.length, reopen === "same-batch" ? 2 : 1);
      for (const entry of refused) {
        assert.ok(entry.kind === "tool");
        assert.equal(entry.message.isError, true);
        assert.deepEqual(entry.message.content, [
          {
            text: "The probe is already concluded, so no more questions can be posed. Say your closing sentence and end your turn.",
            type: "text",
          },
        ]);
      }
      assert.equal(pending(view).length, 0);
      assert.equal(
        view.questions.length,
        2,
        "no post-conclusion card is saved"
      );
      assert.equal(
        closingRequests,
        reopen === "none" ? 1 : 2,
        "the refused-only batch terminates the prober"
      );
      assert.ok(
        view.entries.some((entry) => entry.kind === "probe-handoff"),
        "the teacher follows"
      );
    });
  }
}

for (const stamped of [true, false]) {
  for (const mechanics of ["choice", "recall"] as const) {
    test(`${stamped ? "stamped" : "unstamped"} ${mechanics} declarations across brief acceptance, replacement and target reopen`, async (t) => {
      const source = await sourceFolder(t);
      const declarations: string[] = [];
      const rosters: string[][] = [];
      const capture = (context: Context) => {
        declarations.push(JSON.stringify(tools(context)));
        rosters.push(tools(context).map((tool) => tool.name));
      };
      const started = await probeSession(t, {
        ...(stamped ? { contextLayout: "event-anchored" as const } : {}),
        mechanics,
        responses: [
          (context: Context) => {
            capture(context);
            return call("read", { path: join(source, "guide.md") });
          },
          (context: Context) =>
            call("probe_prepare", draft(context, stamped, null)),
          (context: Context) => {
            capture(context);
            return call("probe_prepare", draft(context, stamped, "current"));
          },
          (context: Context) => {
            capture(context);
            return pause();
          },
          (context: Context) =>
            call("probe_prepare", {
              action: "reopen",
              anchor: stamped
                ? handleFromMessages(context, "learner")
                : learnerHandleFrom(context),
              goal: "Understand cache expiry.",
              targetRevision: 1,
            }),
          (context: Context) => {
            capture(context);
            return stamped
              ? call(mechanics === "choice" ? "probe" : "recall", {
                  ...probeArgs,
                  supportReceipt: "invented",
                })
              : pause();
          },
          ...(stamped ? [pause()] : []),
        ],
        sources: source,
      });
      await send(started.session, "goal", { kind: "message", text: goal });
      const [question] = pending(started.session.view().record);
      assert.ok(question);
      await send(started.session, "changed-goal", {
        answer: { kind: "submit", values: ["Sketch it"] },
        kind: "answer",
        question,
      });
      const view = started.session.view().record;
      assert.equal(currentTarget(view.entries).revision, 2);
      assert.equal(savedPreparations(view.entries).length, 2);
      assert.equal(declarations.length, 4);
      const prepared = [
        mechanics === "choice" ? "probe" : "recall",
        ...baseRoster,
        "probe_question_check",
        ...(stamped && mechanics === "choice" ? ["probe_finish_choice"] : []),
        ...sourceRoster,
        ...(stamped ? ["session_state"] : []),
        "probe_done",
      ];
      assert.deepEqual(rosters[1], prepared);
      assert.deepEqual(rosters[2], prepared);
      if (stamped) {
        assert.ok(
          declarations.every((value) => value === declarations[0]),
          "declaration bytes stay fixed"
        );
        const result = view.entries.findLast((entry) => entry.kind === "tool");
        assert.ok(result?.kind === "tool");
        assert.deepEqual(result.message.content, [
          { text: refusal(2), type: "text" },
        ]);
      } else {
        assert.deepEqual(rosters[0], [...baseRoster, ...sourceRoster]);
        assert.deepEqual(rosters[3], rosters[0]);
        assert.equal(declarations[1], declarations[2]);
        assert.equal(declarations[0], declarations[3]);
      }
      assert.equal(view.phaseEvents.length, 0);
      assert.equal(started.scripted.remainingResponses(), 0);
    });
  }
}
