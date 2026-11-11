import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  type GroundedProbeOptions,
  groundedProbeResponse,
  isGroundedProbeRequest,
} from "./helpers/grounded-probe.ts";
import { probeSession, sourceFolder } from "./helpers/probe.ts";
import { pending, send } from "./support.ts";

/** A12: the complete new-create journey through the shared faux fixture. */

const questions = [
  {
    correctAnswer: "many",
    explanation: "Each miss independently reaches the database.",
    options: [
      { label: "One request", value: "one" },
      { label: "Many requests", value: "many" },
    ],
    stem: "How many database reads can concurrent misses on one expired key start?",
  },
  {
    correctAnswer: "wait",
    explanation: "Later callers wait for the shared in-flight read.",
    options: [
      { label: "Start another read", value: "duplicate" },
      { label: "Wait for the shared read", value: "wait" },
    ],
    stem: "After one caller starts a shared read, what do later callers do?",
  },
] as const;

function options(): GroundedProbeOptions {
  return {
    ability: "Explain how a shared in-flight read prevents duplicate work",
    assessment: {
      forLearner:
        "- You can explain the shared read.\n- Next, trace the waiters.",
      strands: [
        {
          assessment: "Floor: one read. Ceiling: waiter scope.",
          strand: "single flight",
        },
      ],
      summary: "Build from the shared read.",
    },
    expectation:
      "Names concurrent misses and the shared read later callers wait on.",
    goal: "Understand single-flight caching.",
    guidance: {
      file: "guide.md",
      kind: "file",
      quote: "Single-flight collapses concurrent misses into one database read",
    },
    questions: [...questions],
  };
}

function dispatcher(
  script: ReturnType<typeof groundedProbeResponse>,
  seeTeacher: (context: Context) => void = () => undefined
) {
  return (context: Context) => {
    if (!isGroundedProbeRequest(context)) {
      seeTeacher(context);
      return fauxAssistantMessage("The plan starts from the shared read.");
    }
    return script(context);
  };
}

for (const mechanics of ["choice", "recall"] as const) {
  test(`A12/R1 journey ${mechanics}: discover, prepare, check, diagnostics, conclusion and grounded teacher plan`, async (t) => {
    const source = await sourceFolder(t);
    const script = groundedProbeResponse(options());
    let teacher: Context | undefined;
    const { session } = await probeSession(t, {
      mechanics,
      responses: Array.from({ length: 40 }, () =>
        dispatcher(script, (context) => {
          teacher = context;
        })
      ),
      sources: source,
    });
    assert.equal(session.view().record.probePolicy, "source-grounded");
    await send(session, "goal", {
      kind: "message",
      text: "I want to understand single-flight caching.",
    });
    const first = session.view().record;
    for (const name of [
      "ls",
      "read",
      "probe_prepare",
      "probe_question_check",
    ]) {
      const saved = first.entries.find(
        (entry) => entry.kind === "tool" && entry.message.toolName === name
      );
      assert.ok(saved?.kind === "tool", `missing saved ${name}`);
      assert.equal(saved.message.isError, false, `failed ${name}`);
    }
    const opened = pending(first);
    assert.equal(opened.length, 1);
    const [firstQuestion] = opened;
    assert.ok(firstQuestion);
    await send(session, "answer-1", {
      answer: {
        confidence: 80,
        kind: "submit",
        values: mechanics === "choice" ? ["many"] : [],
        ...(mechanics === "recall"
          ? { text: "Every miss reaches the database independently." }
          : {}),
      },
      kind: "answer",
      question: firstQuestion,
    });
    const second = pending(session.view().record);
    assert.equal(second.length, 1, "an adaptive second diagnostic is pending");
    const [secondQuestion] = second;
    assert.ok(secondQuestion);
    await send(session, "answer-2", {
      answer: {
        confidence: 70,
        kind: "submit",
        values: mechanics === "choice" ? ["wait"] : [],
        ...(mechanics === "recall"
          ? { text: "Later callers wait for the shared in-flight read." }
          : {}),
      },
      kind: "answer",
      question: secondQuestion,
    });
    const done = session.view().record;
    assert.equal(done.phaseEvents.length, 1);
    assert.equal(pending(done).length, 0);
    assert.ok(
      done.entries.some(
        (entry) =>
          entry.kind === "tool" &&
          entry.message.toolName === "probe_done" &&
          !entry.message.isError
      )
    );
    assert.ok(done.entries.some((entry) => entry.kind === "probe-handoff"));
    assert.ok(teacher, "the teacher request was composed");
    const teacherText = JSON.stringify(teacher.messages);
    // R1: the teacher plans from the normal private transcript. Public history/stream/snapshot
    // privacy is asserted separately; the model context keeps the accepted preparation.
    for (const grounding of [
      "Understand single-flight caching.",
      "Names concurrent misses and the shared read later callers wait on",
      "probe_question_check",
      "probe_prepare",
    ]) {
      assert.ok(
        teacherText.includes(grounding),
        `teacher context omits ${grounding}`
      );
    }
  });
}
