import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { openStore } from "@learning-harness/record";
import {
  createHistorical,
  id,
  labsDirectory,
  probeArgs,
  start,
} from "./support.ts";

// The native recovery controls offer Continue for these three states and Retry
// for reply-failed. Keep discovery in step with the actual opened SessionView.
const waitingByRecovery = {
  "continue-required": "reply",
  none: undefined,
  "reply-aborted": "reply",
  "reply-failed": "retry",
  "teacher-pending": "reply",
} as const;

for (const scenario of [
  { name: "settled", recovery: "none" },
  { name: "failed", recovery: "reply-failed" },
  { name: "aborted", recovery: "reply-aborted" },
  { name: "interrupted", recovery: "continue-required" },
  { name: "question", recovery: "none" },
  { name: "teacher-pending", recovery: "teacher-pending" },
] as const) {
  test(`saved learning waiting matches SessionView recovery: ${scenario.name}`, async (t) => {
    const labs = await labsDirectory(t);
    const store = await openStore(labs, join(labs, "../learning"));
    t.after(() => store.close());
    const record = await createHistorical(store, labs, {
      createId: "waiting",
      mechanics: "choice",
    });
    const accepted = await record.commit({
      command: id("opening"),
      input: { kind: "message", text: "Understand caching." },
      kind: "input",
      now: 1,
    });
    assert.ok(accepted.kind === "accepted" && accepted.startTurn);
    const turn = accepted.startTurn;
    const outcome =
      scenario.name === "failed" || scenario.name === "aborted"
        ? scenario.name
        : "complete";
    const stopReason = {
      aborted: "aborted",
      complete: "stop",
      failed: "error",
    } as const;
    if (scenario.name === "teacher-pending") {
      const assessment = { strands: [] };
      await record.commit({
        kind: "message-end",
        message: fauxAssistantMessage(
          fauxToolCall("probe_done", { assessment }, { id: "done" })
        ),
        messageId: "conclusion",
        turn,
      });
      await record.commit({
        kind: "message-end",
        message: {
          content: [{ text: "Saved.", type: "text" }],
          details: {
            event: {
              assessment,
              id: "assessment",
              source: { assistantId: "conclusion", ordinal: 0 },
              type: "probe-concluded",
            },
            ok: true,
          },
          isError: false,
          role: "toolResult",
          timestamp: 2,
          toolCallId: "done",
          toolName: "probe_done",
        },
        messageId: "conclusion-result",
        turn,
      });
    } else if (scenario.name !== "interrupted") {
      await record.commit({
        kind: "message-end",
        message:
          scenario.name === "question"
            ? fauxAssistantMessage(fauxToolCall("probe", probeArgs))
            : fauxAssistantMessage("Saved reply.", {
                stopReason: stopReason[outcome],
              }),
        messageId: "reply",
        turn,
      });
    }
    if (scenario.name !== "interrupted") {
      await record.commit({
        kind: "settle",
        now: 3,
        outcome,
        turn,
      });
    }
    await store.close();

    const { sessions, scripted } = await start(
      t,
      [fauxAssistantMessage("Must not run.")],
      labs
    );
    const [summary] = (await sessions.listLearning()).learningSessions;
    assert.ok(summary);
    const opened = await sessions.open(record.view().id);
    const view = opened.view();
    assert.equal(view.recovery.kind, scenario.recovery);
    const expected = view.record.questions.some((q) => q.kind === "pending")
      ? "answer"
      : waitingByRecovery[view.recovery.kind];
    assert.equal(summary.waiting, expected);
    assert.equal(
      (await sessions.listLearning()).learningSessions[0]?.waiting,
      expected
    );
    assert.equal(
      scripted.remainingResponses(),
      1,
      "listing/open never asks the tutor"
    );
  });
}
