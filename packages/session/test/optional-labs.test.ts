import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  doneArgs,
  labsDirectory,
  only,
  pending,
  send,
  start,
} from "./support.ts";

const tool = (name: string, input: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, input), { stopReason: "toolUse" });

for (const route of ["no-fit", "decline"] as const) {
  test(`a ${route} lab route leaves conceptual teaching usable in the same conversation`, async (t) => {
    const labs = await labsDirectory(t);
    if (route === "no-fit") {
      await Promise.all(
        ["cache-stampede", "hot-keys"].map((lab) =>
          rm(join(labs, lab, "spec.md"))
        )
      );
    }
    const steps: FauxResponseStep[] = [
      tool("probe_done", doneArgs),
      fauxAssistantMessage("Starting point saved."),
      tool("plan_init", {
        mermaid:
          "graph TD\n misses[Independent misses] --> shared[Shared work]",
      }),
      fauxAssistantMessage(
        "We will derive shared work from independent misses. Does that route fit?"
      ),
      tool("lab_list", {}),
      ...(route === "decline"
        ? [tool("lab_read", { lab: "cache-stampede" })]
        : []),
      (context) => {
        const listed = context.messages.findLast(
          (message) =>
            message.role === "toolResult" && message.toolName === "lab_list"
        );
        assert.ok(listed?.role === "toolResult");
        if (route === "no-fit") {
          const block = listed.content.find((item) => item.type === "text");
          assert.ok(block?.type === "text");
          assert.deepEqual(JSON.parse(block.text).labs, []);
        }
        return fauxAssistantMessage(
          route === "decline"
            ? "Cache-stampede could illustrate this, but you may keep learning without it."
            : "No matching lab is available. We can continue with a conceptual example."
        );
      },
      tool("quiz", {
        correctAnswer: "share",
        explanation:
          "An in-flight promise can share one operation among callers.",
        nodeId: "shared",
        options: [
          { label: "Share the in-flight read", value: "share" },
          { label: "Each run another read", value: "duplicate" },
        ],
        question: "How could concurrent requests avoid duplicating a read?",
        type: "predict",
      }),
    ];
    const { sessions, scripted } = await start(t, steps, labs);
    const session = await sessions.createLearning({
      createId: route,
      mechanics: "choice",
    });
    const identity = session.id;
    await send(session, "goal", {
      kind: "message",
      text: "Understand shared work.",
    });
    await send(session, "approve", {
      kind: "message",
      text: "Yes. Is there an existing lab for this?",
    });
    assert.equal(session.view().record.lab, undefined);
    await send(session, "conceptual", {
      kind: "message",
      text: "Continue without a lab.",
    });
    assert.equal(session.id, identity);
    assert.equal(session.view().record.lab, undefined);
    assert.equal(scripted.remainingResponses(), 0);
    const question = only(
      session
        .view()
        .record.questions.filter((state) => state.kind === "pending")
    );
    assert.equal(question.entry.face.nodeId, "shared");
    assert.equal(pending(session.view().record).length, 1);
    assert.equal(
      session
        .view()
        .record.entries.some(
          (entry) => entry.kind === "user" && entry.origin === "lab-material"
        ),
      false
    );
  });
}
