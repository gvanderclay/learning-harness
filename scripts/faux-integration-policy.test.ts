import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { start } from "../packages/session/test/support.ts";
import {
  completionFixtureCreateId,
  configureIntegrationCreation,
  fauxGrounded,
} from "./faux-app.ts";
import { conversationResponse } from "./faux-practice.ts";
import { preparePracticePreview } from "./faux-preview.ts";

test("ordinary fake practice preview resolves the stamped partial card without changing its final state", async (t) => {
  const grounded = fauxGrounded({
    ability: "Explain shared work",
    assessment: {
      forLearner: "- Establish shared work.",
      strands: [
        { assessment: "No upper boundary measured", strand: "Shared work" },
      ],
    },
    expectation: "Explains waiting",
    goal: "Understand shared reads",
    guidance: { kind: "learner" },
    questions: [],
  });
  const response = (context: Parameters<typeof grounded>[0]) =>
    conversationResponse(context) ?? grounded(context);
  const { sessions } = await start(
    t,
    Array.from({ length: 32 }, () => response)
  );
  const practice = await sessions.open(await preparePracticePreview(sessions));
  assert.equal(practice.view().record.kind, "practice");
});
test("only fake integration mode can seed old policy; ordinary and the native completion fixture remain stamped", async (t) => {
  const ordinary = await start(t, []);
  configureIntegrationCreation(
    ordinary.sessions,
    join(ordinary.labs, "../learning"),
    false
  );
  const normal = await ordinary.sessions.createLearning({
    createId: "ordinary-launch",
    mechanics: "choice",
  });
  assert.deepEqual(normal.view().record.probeConclusionPolicy, {
    kind: "answer-evidence",
    version: 1,
  });
  const integration = await start(t, []);
  configureIntegrationCreation(
    integration.sessions,
    join(integration.labs, "../learning"),
    true
  );
  const legacy = await integration.sessions.createLearning({
    createId: "transport-only",
    mechanics: "choice",
  });
  assert.equal(legacy.view().record.probeConclusionPolicy, undefined);
  assert.equal(legacy.view().record.probePolicy, "source-grounded");
  const stamped = await integration.sessions.createLearning({
    createId: completionFixtureCreateId,
    mechanics: "choice",
  });
  assert.deepEqual(stamped.view().record.probeConclusionPolicy, {
    kind: "answer-evidence",
    version: 1,
  });
  const repeated = await integration.sessions.createLearning({
    createId: "transport-only",
    mechanics: "choice",
  });
  assert.equal(repeated.id, legacy.id);
});
