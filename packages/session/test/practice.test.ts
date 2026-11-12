import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { snapshot } from "../src/history.ts";
import { doneArgs, historical, id, send, settled, start } from "./support.ts";

const reused = /id-reused/u;
const invalid = /invalid-lab/u;
const toolUse = { stopReason: "toolUse" } as const;
const pose = {
  mode: "recall",
  modelSolution:
    "PRIVATE COMMITMENT: share the in-flight promise, then remove it.",
  statement: "Ten readers miss a hot key. How could they share the fetch?",
  target: ["flight"],
};
const conclusion = {
  missClass: "cue",
  outcome: "solvedWithHints",
  retest: true,
  rung: "R1",
  verdict: "You shared the outstanding fetch.",
};

test("practice starts from a saved plan, commits privately, keeps thinking/hints live, reveals and pauses, then reopens", async (t) => {
  const { sessions, scripted, labs } = await start(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), toolUse),
    fauxAssistantMessage("Ready to plan."),
    fauxAssistantMessage(
      fauxToolCall("plan_init", {
        mermaid: "graph TD\n misses[Cache misses] --> flight[Single flight]",
      }),
      toolUse
    ),
    fauxAssistantMessage("A route through shared work."),
    fauxAssistantMessage(fauxToolCall("practice_material", {}), toolUse),
    fauxAssistantMessage(
      fauxToolCall("problem", pose, { id: "same-provider-id" }),
      toolUse
    ),
    fauxAssistantMessage("What work is already running?"),
    fauxAssistantMessage(fauxToolCall("conclude", conclusion), toolUse),
    fauxAssistantMessage("The shared promise is the load-bearing move."),
    fauxAssistantMessage(
      fauxToolCall(
        "problem",
        {
          ...pose,
          statement:
            "Two image requests arrive before a resize completes. What can they share?",
        },
        { id: "same-provider-id" }
      ),
      toolUse
    ),
  ]);
  const learning = await historical(sessions, labs, "practice-source");
  await send(learning, "learn", {
    kind: "message",
    text: "Map shared cache work.",
  });
  await settled(learning);
  const practice = await sessions.createLearning({
    createId: "practice-new",
    mechanics: "choice",
    practiceFrom: learning.id,
  });
  assert.ok(practice.view().record.practice);
  assert.equal(practice.view().record.kind, "practice");
  assert.equal(
    (
      await sessions.createLearning({
        createId: "practice-new",
        mechanics: "choice",
        practiceFrom: learning.id,
      })
    ).id,
    practice.id
  );
  await assert.rejects(
    sessions.createLearning({ createId: "practice-new", mechanics: "choice" }),
    reused
  );
  await assert.rejects(
    sessions.createLearning({
      createId: "practice-from-practice",
      mechanics: "choice",
      practiceFrom: practice.id,
    }),
    invalid
  );
  const original = structuredClone(practice.view().record.practice);
  await send(practice, "start", { kind: "message", text: "Start practice." });
  await settled(practice);
  let publicView = snapshot(practice.view());
  assert.equal(publicView.phase, "practice");
  assert.equal(
    JSON.stringify(publicView).includes("PRIVATE COMMITMENT"),
    false
  );
  assert.ok(
    publicView.history.some((item) => item.kind === "practice-problem")
  );
  await send(practice, "hint", {
    kind: "message",
    text: "I'm stuck; a hint please.",
  });
  await settled(practice);
  assert.equal(
    JSON.stringify(snapshot(practice.view())).includes("PRIVATE COMMITMENT"),
    false
  );
  await send(practice, "answer", {
    kind: "message",
    text: "I would share the outstanding promise.",
  });
  await settled(practice);
  publicView = snapshot(practice.view());
  assert.ok(JSON.stringify(publicView).includes(pose.modelSolution));
  assert.equal(
    publicView.history.filter((item) => item.kind === "practice-problem")
      .length,
    1
  );
  const replay = await practice.submit({
    action: { kind: "message", text: "Next problem" },
    id: id("next"),
  });
  assert.equal(replay.kind, "accepted");
  await settled(practice);
  assert.equal(
    snapshot(practice.view()).history.filter(
      (item) => item.kind === "practice-problem"
    ).length,
    2
  );
  assert.equal(scripted.remainingResponses(), 0);
  const saved = snapshot(practice.view());
  await sessions.close();
  const reopenedStore = await start(t, [], labs);
  const reopened = await reopenedStore.sessions.open(practice.id);
  assert.deepEqual(snapshot(reopened.view()), saved);
  assert.deepEqual(reopened.view().record.practice, original);
  assert.equal(
    (await reopenedStore.sessions.listLearning()).learningSessions.find(
      (item) => item.id === practice.id
    )?.waiting,
    "answer"
  );
  assert.equal(
    (await reopenedStore.sessions.listLearning()).learningSessions.find(
      (item) => item.id === practice.id
    )?.phase,
    "practice"
  );
});
