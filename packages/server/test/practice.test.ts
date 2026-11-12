import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  assessment,
  command,
  fixture,
  headers,
  historicalSession,
  settled,
  snapshot,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const pose = {
  mode: "recall",
  modelSolution: "PRIVATE PRACTICE COMMITMENT",
  statement: "Two callers miss the same key. What work can they share?",
};
const end = {
  missClass: "cue",
  outcome: "surrendered",
  retest: true,
  rung: null,
  verdict: "You asked to stop this problem.",
};

test("HTTP practice requires a saved plan, protects the commitment over snapshot/SSE, gates mixed batches and restores the pause", async (t) => {
  const f = await fixture(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", { assessment }), toolUse),
    fauxAssistantMessage("Done."),
    fauxAssistantMessage(
      fauxToolCall("plan_init", {
        mermaid: "graph TD\n misses[Cache misses] --> shared[Shared work]",
      }),
      toolUse
    ),
    fauxAssistantMessage("Route proposed."),
    fauxAssistantMessage(
      [
        fauxToolCall("conclude", end),
        fauxToolCall("problem", { ...pose, target: ["unknown"] }),
      ],
      toolUse
    ),
    fauxAssistantMessage(
      [fauxToolCall("problem", pose), fauxToolCall("conclude", end)],
      toolUse
    ),
    fauxAssistantMessage(fauxToolCall("problem", pose), toolUse),
    fauxAssistantMessage(
      "Still on the original problem; try sharing the outstanding work."
    ),
    fauxAssistantMessage(
      [
        fauxToolCall("conclude", end),
        fauxToolCall("problem", { ...pose, statement: "Must wait for Next" }),
      ],
      toolUse
    ),
    fauxAssistantMessage(
      "Take your time; ask about this solution before moving on."
    ),
  ]);
  const source = await historicalSession(f.sessions, f.labs, "source");
  const create = (createId: string, practiceFrom = source) =>
    f.app.inject({
      headers,
      method: "POST",
      payload: { createId, mechanics: "choice", practiceFrom },
      url: "/v1/learning-sessions",
    });
  assert.equal((await create("no-plan")).statusCode, 400);
  assert.equal(
    (
      await command(f.app, source, "learn", {
        kind: "message",
        text: "Plan shared work.",
      })
    ).statusCode,
    202
  );
  await settled(f.sessions, source);
  const created = await create("practice");
  assert.equal(created.statusCode, 201, created.body);
  const { id } = created.json<{ id: string }>();
  const labChoice = await command(f.app, id, "choose-lab", {
    kind: "use-lab",
    lab: "cache-stampede",
  });
  assert.equal(labChoice.statusCode, 409);
  assert.equal(
    labChoice.json<{ code: string }>().code,
    "practice-material-fixed"
  );
  assert.equal((await create("practice")).json<{ id: string }>().id, id);
  assert.equal(
    (
      await command(f.app, id, "start", {
        kind: "message",
        text: "Start practice",
      })
    ).statusCode,
    202
  );
  await settled(f.sessions, id);
  let opened = await snapshot(f.app, id);
  assert.equal(opened.phase, "practice");
  assert.equal(
    opened.history.filter((item) => item.kind === "practice-problem").length,
    1
  );
  assert.equal(JSON.stringify(opened).includes(pose.modelSolution), false);
  const session = await f.sessions.open(
    id as Parameters<typeof f.sessions.open>[0]
  );
  const feed = await session.watch();
  for await (const event of feed.events) {
    assert.equal(JSON.stringify(event).includes(pose.modelSolution), false);
    if (event.type === "agent_end") {
      break;
    }
  }
  feed.close();
  await command(f.app, id, "hint", { kind: "message", text: "A hint?" });
  await settled(f.sessions, id);
  opened = await snapshot(f.app, id);
  assert.equal(
    opened.history.filter((item) => item.kind === "practice-problem").length,
    1
  );
  assert.equal(
    opened.history.filter((item) => item.kind === "practice-conclusion").length,
    0
  );
  await command(f.app, id, "surrender", {
    kind: "message",
    text: "End this problem, please.",
  });
  await settled(f.sessions, id);
  opened = await snapshot(f.app, id);
  assert.equal(
    opened.history.filter((item) => item.kind === "practice-problem").length,
    1
  );
  const conclusion = opened.history.find(
    (item) => item.kind === "practice-conclusion"
  );
  assert.ok(conclusion?.kind === "practice-conclusion");
  assert.equal(conclusion.solution, pose.modelSolution);
  assert.equal(conclusion.retest, true);
  assert.deepEqual((await snapshot(f.app, id)).history, opened.history);
});
