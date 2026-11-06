import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import {
  assessment,
  id,
  labsDirectory,
  only,
  pending,
  promptsDirectory,
  send,
} from "./support.ts";

const tool = (name: string, input: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, input), { stopReason: "toolUse" });
const prediction =
  "With single-flight already implemented, one fetch per expiry cohort; 70% confident because concurrent misses should share the in-flight promise.";
const observations =
  "k6 summary: p50 6 ms, p99 8 ms, errors 0%. I do not have the database-fetch log yet.";
const log =
  "event:1 database fetch starting at 00:00:05, 00:00:10, 00:00:15. This excerpt covers the three expiry windows I observed.";
const labSpec = `# Cache stampede

## Goal
Explain hot-key expiry and shared database work.

## Path
Existing single-flight implementation; event 1 TTL 5 seconds; database wait 50 ms.
The existing external recipe is just run-k6 using /scripts/load.ts.
Bring back k6 latency/errors and the relevant event:1 database fetch starting log excerpt.

## Who writes
Learner: prediction, external run and observations. No code changes in this experiment.
Agent: explain and discuss; no course-file writes or command execution.

## Predictions
Historical prediction: all HTTP requests are capped by a pool of ten.

## Results
Historical results, not a newly observed run.
`;

// This is a scripted transport/evidence-transfer fixture, not a model-quality or retention test.
test("one saved goal reaches a chosen lab, supplied evidence discussion and an applied transfer check", async (t) => {
  const labs = await labsDirectory(t);
  await writeFile(join(labs, "cache-stampede/spec.md"), labSpec);
  const scripted = faux([
    tool("probe_done", { assessment }),
    fauxAssistantMessage("Your starting point is saved."),
    tool("plan_init", {
      mermaid:
        "graph TD\n misses[Independent misses] --> coalescing[Shared work] --> evidence[Measured evidence]",
    }),
    tool("ask_user_question", {
      options: [
        { label: "Use that route", value: "yes" },
        { label: "Revise it", value: "revise" },
      ],
      question:
        "We can build from independent misses to shared work, then test what a measured run establishes. Does that route fit?",
    }),
    tool("lab_list", {}),
    tool("lab_read", { lab: "cache-stampede" }),
    fauxAssistantMessage(
      "Cache-stampede serves this route by making concurrent misses observable. Its spec says single-flight already exists; this is an investigation, not a request to rebuild it. You can choose it with Use this lab or keep learning without a lab."
    ),
    tool("ask_user_question", {
      question:
        "The experiment checks whether requests in an expiry cohort share database work. First record your prediction: outcome, confidence and because. Keep the expected result separate from historical spec results.",
    }),
    fauxAssistantMessage(
      "Record that prediction in the spec before running. In your external terminal, use just run-k6, whose existing script is /scripts/load.ts. Bring back the latency/error summary and the relevant event:1 database fetch starting log excerpt. The app will not execute this command."
    ),
    tool("ask_user_question", {
      question:
        "The latency summary alone cannot establish one database fetch per expiry. Please bring the event-1 fetch log excerpt and its observation window; until then that claim is not measured.",
    }),
    fauxAssistantMessage(
      [
        {
          text: "Your supplied excerpt shows one fetch in each of three observed expiry windows. That supports shared work for those windows, not a universal guarantee. The k6 figures describe latency and errors in your supplied summary, not a run I executed. The spec's old pool prediction is historical material, not your fresh answer. If a second process has its own in-memory promise, that promise is not shared across processes.",
          type: "text",
        },
        fauxToolCall("quiz", {
          correctAnswer: "local",
          explanation:
            "Separate process memory cannot share the in-flight promise; the guard coalesces locally, not globally.",
          nodeId: "evidence",
          options: [
            {
              label: "One database fetch across every process",
              value: "global",
            },
            {
              label: "At most one in-flight fetch per process for that key",
              value: "local",
            },
          ],
          question:
            "Two API processes each keep a separate in-memory single-flight promise. Both miss the same key at once. What can this guard establish?",
          type: "check",
        }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(
      "Yes: the measured excerpt is bounded evidence, and the in-memory guard is process-local."
    ),
  ]);
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "experiment",
    mechanics: "choice",
  });
  const goal =
    "I want to understand which cache-stampede claims a real experiment can support.";
  await send(session, "goal", { kind: "message", text: goal });
  const beforeChoice = session.view().record;
  assert.equal(beforeChoice.lab, undefined);
  await send(session, "route", {
    answer: { kind: "submit", values: ["yes"] },
    kind: "answer",
    question: only(pending(beforeChoice)),
  });
  assert.equal(
    session.view().record.lab,
    undefined,
    "reading/recommending is not association"
  );
  const stableID = session.id;
  await send(session, "choose-lab", { kind: "use-lab", lab: "cache-stampede" });
  assert.equal(session.id, stableID);
  assert.equal(session.view().record.lab, "cache-stampede");
  await send(session, "prediction", {
    answer: { kind: "submit", text: prediction },
    kind: "answer",
    question: only(pending(session.view().record)),
  });
  await send(session, "observations", { kind: "message", text: observations });
  await send(session, "logs", {
    answer: { kind: "submit", text: log },
    kind: "answer",
    question: only(pending(session.view().record)),
  });
  const transfer = only(
    session
      .view()
      .record.questions.filter((question) => question.kind === "pending")
  );
  assert.equal(transfer.entry.face.kind, "probe");
  await send(session, "transfer", {
    answer: { confidence: 70, kind: "submit", values: ["local"] },
    kind: "answer",
    question: transfer.entry.id,
  });
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(
    await readFile(join(labs, "cache-stampede/spec.md"), "utf8"),
    labSpec,
    "the app never writes predictions or executes the experiment"
  );
  const view = session.view().record;
  const saved = JSON.stringify(view.entries);
  for (const text of [
    goal,
    prediction,
    observations,
    log,
    "latency summary alone cannot establish",
  ]) {
    assert.ok(saved.includes(text));
  }
  assert.equal(view.questions.at(-1)?.kind, "answered");
  const savedHistory = history(view);
  await sessions.close();
  const reopened = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    promptsDirectory,
  });
  t.after(() => reopened.close());
  const restored = await reopened.open(stableID);
  assert.deepEqual(history(restored.view().record), savedHistory);
  const replay = await restored.submit({
    action: { kind: "use-lab", lab: "cache-stampede" },
    id: id("choose-lab"),
  });
  assert.ok(replay.kind === "accepted" && replay.replay);
  assert.deepEqual(history(restored.view().record), savedHistory);
});
