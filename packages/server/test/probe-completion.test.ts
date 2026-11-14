import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { groundedServerStep } from "./grounded.ts";
import {
  assessment,
  command,
  create,
  fixture,
  guide,
  headers,
  settled,
  snapshot,
  sourceFolder,
} from "./support.ts";

test("stamped HTTP/SSE path refuses normal completion and delivers only the fixed partial card", async (t) => {
  const sources = await sourceFolder(t);
  const legacy = groundedServerStep({
    ability: "Share reads",
    assessment,
    closingText: "Saved.",
    expectation: "Explains shared work",
    goal: "Learn caching",
    guide,
    guidePath: "guide.md",
    questions: [],
  });
  const step = (context: Context) => {
    if (
      context.messages.some(
        (message) =>
          message.role === "toolResult" && message.toolName === "probe_done"
      )
    ) {
      return fauxAssistantMessage(
        fauxToolCall("probe_finish_choice", {
          assessment,
          completion: {
            briefId: "current",
            kind: "partial",
            omittedCriteria: [],
            strands: [
              { ceiling: [], criterionId: "c1", floor: [], strandIndex: 0 },
            ],
            targetRevision: 1,
            version: 1,
          },
        }),
        { stopReason: "toolUse" }
      );
    }
    return legacy(context);
  };
  const f = await fixture(
    t,
    Array.from({ length: 15 }, () => step),
    {},
    undefined,
    sources
  );
  await f.app.listen({ host: "127.0.0.1", port: 0 });
  const address = f.app.server.address();
  assert.ok(address && typeof address !== "string");
  const id = await create(f.app, "completion-sse");
  const session = await f.sessions.open(
    id as Parameters<typeof f.sessions.open>[0]
  );
  assert.ok(session.view().record.probeConclusionPolicy);
  const abort = new AbortController();
  t.after(() => abort.abort());
  const response = await fetch(
    `http://127.0.0.1:${address.port}/v1/sessions/${id}/events`,
    {
      headers,
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
    }
  );
  assert.equal(response.status, 200);
  assert.ok(response.body);
  const reader = response.body.getReader();
  assert.equal(
    (
      await command(f.app, id, "goal", {
        kind: "message",
        text: "Learn caching",
      })
    ).statusCode,
    202
  );
  await settled(f.sessions, id);
  assert.equal(
    session.view().record.questions.length,
    1,
    JSON.stringify(session.view().record.turn)
  );
  let wire = "";
  const decoder = new TextDecoder();
  while (!wire.includes("Some assessment limits are still unmeasured.")) {
    // biome-ignore lint/performance/noAwaitInLoops: SSE frames arrive in order on one reader.
    const next = await reader.read();
    if (next.done) {
      break;
    }
    wire += decoder.decode(next.value, { stream: true });
  }
  await reader.cancel();
  assert.ok(wire.includes("Some assessment limits are still unmeasured."));
  assert.ok(wire.includes("Begin teaching with these limits"));
  for (const secret of [
    "criterionId",
    "partialChoice",
    "completion",
    "correctAnswer",
    "fingerprint",
  ]) {
    assert.ok(!wire.includes(`"${secret}"`), secret);
  }
  const view = session.view().record;
  assert.equal(view.phaseEvents.length, 0);
  assert.equal(view.teacherHandoff.kind, "none");
  const refused = view.entries.find(
    (entry) => entry.kind === "tool" && entry.message.toolName === "probe_done"
  );
  assert.ok(refused?.kind === "tool");
  assert.equal((refused.message.details as { ok: boolean }).ok, false);
  assert.equal(refused.message.isError, false);
  assert.equal(view.questions.length, 1);
  const publicSnapshot = await snapshot(f.app, id);
  assert.equal(publicSnapshot.phase, "probe");
  assert.ok(!JSON.stringify(publicSnapshot).includes("criterionId"));
});
