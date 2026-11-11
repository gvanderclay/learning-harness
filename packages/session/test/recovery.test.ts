import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { agentEnd, snapshot } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import {
  answer,
  doneArgs,
  historical,
  id,
  labsDirectory,
  pending,
  probeArgs,
  promptsDirectory,
  send,
  settled,
  start,
} from "./support.ts";

const privateText = /PRIVATE/u;
const opening = { kind: "message", text: "Exact learner input." } as const;

for (const failure of ["returned", "thrown"] as const) {
  for (const afterAnswer of [false, true]) {
    test(`${failure} provider failure ${afterAnswer ? "after an answer" : "after opening"} preserves input and retries explicitly across reopen`, async (t) => {
      const labs = await labsDirectory(t);
      const scripted = faux([
        ...(afterAnswer
          ? [
              fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
                stopReason: "toolUse",
              }),
            ]
          : []),
        ...(failure === "returned"
          ? [
              fauxAssistantMessage("Saved incomplete reply.", {
                errorMessage: "PRIVATE provider credential sentinel",
                stopReason: "error",
              }),
            ]
          : []),
        fauxAssistantMessage("Recovered reply."),
        fauxAssistantMessage("Must not automatically run."),
      ]);
      let calls = 0;
      const models = {
        ...scripted.runtime,
        stream: (...args: Parameters<typeof scripted.runtime.stream>) => {
          calls += 1;
          if (failure === "thrown" && calls === (afterAnswer ? 2 : 1)) {
            throw new Error("PRIVATE thrown provider sentinel");
          }
          return scripted.runtime.stream(...args);
        },
      };
      const sessions = await Sessions.start({
        labsDirectory: labs,
        models,
        promptsDirectory,
      });
      t.after(() => sessions.close());
      const session = await historical(sessions, labs, "journey");
      const feed = await session.watch();
      const events: unknown[] = [];
      const observed = (async () => {
        for await (const event of feed.events) {
          events.push(event);
          if (
            event.type === "agent_end" &&
            event.recovery.kind === "reply-failed"
          ) {
            return;
          }
        }
      })();
      await send(session, "opening", opening);
      if (afterAnswer) {
        const [question] = pending(session.view().record);
        assert.ok(question);
        await send(session, "answer", answer(question, ["many"]));
      }
      await observed;
      feed.close();
      assert.doesNotMatch(JSON.stringify(events), privateText);
      const view = session.view();
      assert.deepEqual(view.recovery, {
        kind: "reply-failed",
        turn: afterAnswer ? "turn:answer" : "turn:opening",
      });
      assert.equal(
        view.record.entries.filter(
          (entry) => entry.kind === "user" && entry.origin === "learner"
        ).length,
        1
      );
      assert.equal(
        view.record.questions.filter((question) => question.kind === "answered")
          .length,
        afterAnswer ? 1 : 0
      );
      assert.equal(
        calls,
        afterAnswer ? 2 : 1,
        "no app/session-layer model retries"
      );
      const wire = snapshot(view);
      assert.equal(wire.recovery.kind, "reply-failed");
      assert.doesNotMatch(JSON.stringify(wire), privateText);
      assert.deepEqual((await settled(session)).at(-1), agentEnd(view));
      await sessions.close();

      const later = await start(
        t,
        [
          fauxAssistantMessage("Recovered reply."),
          fauxAssistantMessage("Must stay unused."),
        ],
        labs
      );
      const reopened = await later.sessions.open(session.id);
      assert.deepEqual(reopened.view().recovery, view.recovery);
      await settled(reopened);
      assert.equal(
        later.scripted.remainingResponses(),
        2,
        "open/watch is inert"
      );
      const receipt = await send(reopened, "retry", { kind: "continue" });
      assert.equal(receipt.kind, "accepted");
      assert.equal(later.scripted.remainingResponses(), 1);
      assert.deepEqual(reopened.view().recovery, { kind: "none" });
      const { record } = reopened.view();
      assert.equal(
        record.entries.filter(
          (entry) => entry.kind === "user" && entry.origin === "learner"
        ).length,
        1
      );
      assert.equal(
        record.questions.filter((question) => question.kind === "answered")
          .length,
        afterAnswer ? 1 : 0
      );
      assert.deepEqual(
        await reopened.submit({
          action: { kind: "continue" },
          id: id("retry"),
        }),
        { ...receipt, replay: true }
      );
      assert.equal(later.scripted.remainingResponses(), 1);
    });
  }
}

test("failure after saved conclusion starts no automatic teacher; retrying runs the teacher, not the prober", async (t) => {
  const { labs, sessions, scripted } = await start(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("", {
      errorMessage: "PRIVATE failure",
      stopReason: "error",
    }),
    (context) => {
      // The leading system message carries the registry as sent (as teaching.test.ts reads it).
      const [first] = context.messages;
      const names = (
        first?.role === "system" ? (first.toolsAdded ?? []) : []
      ).map(({ name }) => name);
      assert.ok(names.includes("plan_init"));
      assert.ok(!names.includes("probe_done"));
      return fauxAssistantMessage("Let's plan.");
    },
  ]);
  const session = await historical(sessions, labs, "journey");
  await send(session, "start", opening);
  assert.equal(session.view().record.phaseEvents.length, 1);
  assert.deepEqual(session.view().recovery, {
    kind: "reply-failed",
    turn: "turn:start",
  });
  assert.equal(scripted.remainingResponses(), 1);
  const resumed = await send(session, "retry", { kind: "continue" });
  assert.equal(resumed.kind, "accepted");
  assert.equal(scripted.remainingResponses(), 0);
  assert.deepEqual(session.view().recovery, { kind: "none" });
});

test("pending sibling question takes precedence over failed reply recovery", async (t) => {
  const { labs, sessions } = await start(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe", probeArgs),
        fauxToolCall("probe", { ...probeArgs, question: "Second?" }),
      ],
      { stopReason: "toolUse" }
    ),
  ]);
  const session = await historical(sessions, labs, "journey");
  await send(session, "start", opening);
  assert.equal(pending(session.view().record).length, 2);
  assert.deepEqual(session.view().recovery, { kind: "none" });
  assert.deepEqual(
    await session.submit({ action: { kind: "continue" }, id: id("retry") }),
    { kind: "refused", reason: "cannot-continue" }
  );
});
