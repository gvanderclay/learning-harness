import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context, JsonObject } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { conclude, phase } from "@learning-harness/phases";
import { compactionState } from "../src/compaction-state.ts";
import { history } from "../src/history.ts";
import { readGate } from "../src/request.ts";
import { groundedProbeResponse } from "./helpers/grounded-probe.ts";
import { sourceFolder, startProbe } from "./helpers/probe.ts";
import { pending, send } from "./support.ts";

const assessment = {
  forLearner: "- Begin with shared work.",
  strands: [{ assessment: "No bounds measured", strand: "Shared work" }],
};
const completion = {
  briefId: "current",
  kind: "partial",
  omittedCriteria: [],
  strands: [{ ceiling: [], criterionId: "c1", floor: [], strandIndex: 0 }],
  targetRevision: 1,
  version: 1,
};
const input = { assessment, completion };
const use = { stopReason: "toolUse" } as const;
function call(name: string, args: JsonObject) {
  return fauxAssistantMessage(fauxToolCall(name, args), use);
}
function text(context: Context) {
  return JSON.stringify(context.messages);
}
for (const selected of ["begin-teaching", "continue", "pause"] as const) {
  test(`stamped partial choice ${selected}: real saved fixed face, refusal, handoff and private limits`, async (t) => {
    const sources = await sourceFolder(t);
    const legacy = groundedProbeResponse({
      ability: "Explain",
      assessment,
      expectation: "Names shared work",
      goal: "Learn shared work",
      guidance: { kind: "learner" },
      questions: [],
    });
    let teacher: Context | undefined;
    const step = (context: Context) => {
      const all = text(context);
      if (all.includes('"name":"plan_init"')) {
        teacher = context;
        return call("ask_user_question", {
          options: [
            { label: "Yes", value: "yes" },
            { label: "Revise", value: "revise" },
          ],
          question: "Confirm this route?",
        });
      }
      const results = context.messages.filter(
        (message) => message.role === "toolResult"
      );
      if (
        results.some((message) => message.toolName === "probe_finish_choice")
      ) {
        if (selected === "continue") {
          return call("ask_user_question", {
            options: [
              { label: "Continue", value: "continue" },
              { label: "Change scope", value: "change" },
            ],
            question: "Which boundary next?",
          });
        }
        if (
          results.filter((message) => message.toolName === "probe_done")
            .length > 1
        ) {
          return fauxAssistantMessage("Your starting point is saved.");
        }
        return call("probe_done", input);
      }
      if (results.some((message) => message.toolName === "probe_done")) {
        return call("probe_finish_choice", input);
      }
      return legacy(context);
    };
    const started = await startProbe(t, {
      responses: Array.from({ length: 20 }, () => step),
      sources,
    });
    const session = await started.sessions.createLearning({
      createId: `completion-${selected}`,
      mechanics: "choice",
    });
    const events: unknown[] = [];
    const feed = await session.watch();
    const consuming = (async () => {
      for await (const event of feed.events) {
        events.push(event);
      }
    })();
    t.after(async () => {
      feed.close();
      await consuming;
    });
    await send(session, "goal", { kind: "message", text: "Learn shared work" });
    const before = session.view().record;
    assert.equal(before.phaseEvents.length, 0);
    assert.equal(before.teacherHandoff.kind, "none");
    // The live gate reads every call in the executing batch, independent of execution order.
    const complete = {
      ...input,
      completion: { ...completion, kind: "complete" },
    };
    for (const order of ["prepare-first", "done-first"] as const) {
      const prepare = fauxToolCall(
        "probe_prepare",
        { action: "commit" },
        { id: "prepare" }
      );
      const done = fauxToolCall("probe_done", complete, { id: "done" });
      const owner = {
        id: "ordering",
        kind: "assistant" as const,
        message: fauxAssistantMessage(
          order === "prepare-first" ? [prepare, done] : [done, prepare],
          use
        ),
        questions: [],
        turn: "turn:ordering" as import("@learning-harness/record").TurnId,
      };
      const view = {
        ...before,
        entries: [...before.entries, owner],
        questions: [],
      };
      const refusedMutation = conclude(complete, readGate(view, "done"));
      assert.equal(refusedMutation.ok, false);
      if (!refusedMutation.ok) {
        assert.ok(
          refusedMutation.error.includes("batch containing probe_prepare")
        );
      }
    }
    const refused = before.entries.find(
      (entry) =>
        entry.kind === "tool" && entry.message.toolName === "probe_done"
    );
    assert.ok(refused?.kind === "tool");
    assert.equal(refused.message.isError, false);
    assert.equal((refused.message.details as { ok: boolean }).ok, false);
    assert.equal(
      before.questions.length,
      1,
      "refused conclusion creates no card; only explicit finish choice does"
    );
    const [choice] = before.questions;
    assert.ok(choice);
    assert.equal(choice.entry.face.kind, "ask");
    assert.equal(
      choice.entry.face.text,
      "Some assessment limits are still unmeasured. How would you like to proceed?"
    );
    assert.ok(choice.entry.face.details?.includes("starting point unmeasured"));
    assert.ok(choice.entry.face.details?.includes("upper boundary unmeasured"));
    if (choice.entry.face.kind === "ask") {
      assert.deepEqual(
        choice.entry.face.options.map((option) => option.label),
        ["Continue diagnosis", "Begin teaching with these limits", "Pause here"]
      );
    }
    await send(session, "decision", {
      answer: { kind: "submit", values: [selected] },
      kind: "answer",
      question: choice.entry.id,
    });
    const after = session.view().record;
    if (selected === "begin-teaching") {
      assert.equal(after.phaseEvents.length, 1);
      assert.notEqual(phase(after).kind, "probe");
      const [event] = after.phaseEvents;
      assert.equal(event?.completion?.kind, "partial");
      assert.equal(event?.completion?.limits.length, 2);
      assert.ok(event?.assessment.forLearner?.includes("Assessment limits:"));
      const answer = after.entries.find(
        (entry) =>
          entry.kind === "tool" &&
          entry.message.toolName === "probe_finish_choice"
      );
      assert.ok(answer?.kind === "tool");
      const answerText = JSON.stringify(answer.message.content);
      assert.ok(answerText.includes("Call probe_done now"), answerText);
      assert.ok(answerText.includes("omit partialChoice"), answerText);
      assert.ok(teacher);
      assert.ok(
        text(teacher).includes("Never prune an unmeasured unit as already held")
      );
      const compact = compactionState(after);
      assert.ok(
        compact.includes("no demonstrated prerequisite") ||
          compact.includes('"bound":"floor"')
      );
      assert.ok(compact.includes('"partialChoice"'));
      const publicHistory = JSON.stringify(history(after));
      for (const secret of [
        "Call probe_done now",
        '"completion"',
        '"partialChoice"',
        '"criterionId"',
        '"outcomes"',
        '"floor":',
        '"ceiling":',
      ]) {
        assert.ok(!publicHistory.includes(secret), secret);
        assert.ok(!JSON.stringify(events).includes(secret), secret);
      }
    } else {
      assert.equal(after.phaseEvents.length, 0);
      assert.equal(after.teacherHandoff.kind, "none");
      if (selected === "pause") {
        assert.equal(pending(after).length, 0);
        assert.equal(after.turn.kind, "settled");
        assert.equal(teacher, undefined);
      } else {
        assert.equal(pending(after).length, 1);
      }
    }
  });
}
