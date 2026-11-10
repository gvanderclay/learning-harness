import assert from "node:assert/strict";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  loadLearningProbePrompt,
  loadTeacherPrompt,
  phase,
} from "@learning-harness/phases";
import { snapshot } from "../src/history.ts";
import type { Session, Sessions } from "../src/index.ts";
import {
  answer,
  doneArgs,
  id,
  only,
  pending,
  probeArgs,
  promptsDirectory,
  record,
  send,
  settled,
  start,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const patterns = {
  cycle: /would create a cycle/u,
  handoff: /call plan_init and present the plan/u,
  missingNode: /matches no node/u,
  toolError: /isError":true/u,
  unknownNode: /matches no node in this session's plan map/u,
};
const mapA =
  "graph TD\n  misses[Cache misses] --> expiry[Concurrent expiry]\n  expiry --> fix[Single flight]";
const mapB =
  "graph TD\n  misses[Cache misses] --> ttl[TTL expiry] --> expiry[Concurrent expiry]\n  expiry --> fix[Single flight]";
const quiz = (type: "predict" | "check", nodeId: string) => ({
  correctAnswer: "many",
  explanation: "Every concurrent miss goes to the database.",
  nodeId,
  options: [
    { label: "One", value: "one" },
    { label: "Many", value: "many" },
  ],
  question: `(${type}) How many readers reach the database when the key expires?`,
  type,
});

function untagged(input: ReturnType<typeof quiz>) {
  const { nodeId: _nodeId, ...rest } = input;
  return rest;
}

interface Request {
  readonly label: string;
  readonly last: string;
  readonly system: string;
  readonly tools: readonly string[];
}

function respond(
  requests: Request[],
  label: string,
  reply: ReturnType<typeof fauxAssistantMessage>
): FauxResponseStep {
  return (context: Context) => {
    // The leading system message carries the prompt and the registry as sent (as faux-app reads it).
    const [first] = context.messages;
    const system = first?.role === "system" ? first : undefined;
    requests.push({
      label,
      last: JSON.stringify(context.messages.at(-1)),
      system: typeof system?.content === "string" ? system.content : "",
      tools: (system?.toolsAdded ?? []).map((tool) => tool.name),
    });
    return reply;
  };
}

/** Probe, conclusion, automatic teacher plan, revision, approval, predict, teach, check. */
function script(requests: Request[]): FauxResponseStep[] {
  return [
    respond(
      requests,
      "probe",
      fauxAssistantMessage(
        fauxToolCall("probe", probeArgs, { id: "q1" }),
        toolUse
      )
    ),
    respond(
      requests,
      "conclude",
      fauxAssistantMessage(
        fauxToolCall("probe_done", doneArgs, { id: "d" }),
        toolUse
      )
    ),
    respond(requests, "closing", fauxAssistantMessage("I have what I need.")),
    respond(
      requests,
      "propose",
      fauxAssistantMessage(
        [
          fauxText("We start from cache misses and build to single flight."),
          fauxToolCall("plan_init", { mermaid: mapA }, { id: "p1" }),
        ],
        toolUse
      )
    ),
    respond(
      requests,
      "ask-confirm",
      fauxAssistantMessage("Does this route work for you?")
    ),
    respond(
      requests,
      "revise",
      fauxAssistantMessage(
        [
          fauxText("Adding TTL expiry."),
          fauxToolCall("plan_init", { mermaid: mapB }, { id: "p2" }),
        ],
        toolUse
      )
    ),
    respond(
      requests,
      "re-present",
      fauxAssistantMessage("Revised. Shall we begin?")
    ),
    respond(
      requests,
      "predict",
      fauxAssistantMessage(
        fauxToolCall("quiz", quiz("predict", "ttl"), { id: "q2" }),
        toolUse
      )
    ),
    respond(
      requests,
      "teach-check",
      fauxAssistantMessage(
        [
          fauxText("When a key's TTL lapses, every reader misses at once."),
          fauxToolCall("quiz", quiz("check", "ttl"), { id: "q3" }),
        ],
        toolUse
      )
    ),
    respond(
      requests,
      "react",
      fauxAssistantMessage("Right: that is the stampede.")
    ),
  ];
}

async function learning(
  sessions: Sessions,
  createId = "goal"
): Promise<Session> {
  return await sessions.createLearning({ createId, mechanics: "choice" });
}

test("goal-first learning: probe, automatic fresh teacher, proposed and revised map, approval, predict, teach and check", async (t) => {
  const requests: Request[] = [];
  const { labs, scripted, sessions } = await start(t, script(requests));
  const [probePrompt, teacherPrompt] = await Promise.all([
    loadLearningProbePrompt(promptsDirectory),
    loadTeacherPrompt(promptsDirectory),
  ]);
  const session = await learning(sessions);
  await send(session, "m1", {
    kind: "message",
    text: "I want to understand cache stampedes.",
  });
  const feed = await session.watch();
  const seen = record(feed);
  await session.submit({
    action: answer(only(pending(session.view().record)), ["many"]),
    id: id("a1"),
  });
  // The first live agent_end is emitted only after the fresh teacher settles.
  await settled(session);
  feed.close();
  // Watching an idle session first replays its settled state (pending question, agent_end).
  const all = await seen;
  const stream = all.slice(
    all.findIndex((event) => event.type === "agent_end") + 1
  );
  const starts = stream.filter((event) => event.type === "agent_start");
  const ends = stream.filter((event) => event.type === "agent_end");
  assert.equal(starts.length, 2, "prober turn and teacher turn");
  assert.equal(
    ends.length,
    1,
    "no agent_end between prober settlement and the teacher"
  );
  assert.ok(!stream.some((event) => event.type === "teacher_ready"));
  assert.deepEqual(
    requests.map((request) => request.label),
    ["probe", "conclude", "closing", "propose", "ask-confirm"]
  );
  for (const request of requests.slice(0, 3)) {
    assert.equal(request.system, probePrompt);
    assert.deepEqual(request.tools, [
      "probe",
      "ask_user_question",
      "read",
      "ls",
      "find",
      "grep",
      "pdf",
      "probe_done",
    ]);
  }
  for (const request of requests.slice(3)) {
    assert.equal(request.system, teacherPrompt);
    assert.deepEqual(request.tools, [
      "quiz",
      "ask_user_question",
      "plan_init",
      "lab_list",
      "lab_read",
      "read",
      "ls",
      "find",
      "grep",
      "pdf",
    ]);
  }
  assert.match(requests[3]?.last ?? "", patterns.handoff);
  let view = session.view();
  assert.equal(phase(view.record).kind, "plan");
  assert.equal(view.record.teacherHandoff.kind, "consumed");
  assert.equal(view.recovery.kind, "none");
  let wire = snapshot(view);
  assert.equal(wire.continuation, "teacher");
  assert.equal(wire.phase, "plan");
  const firstMap = wire.history.find((item) => item.kind === "plan");
  assert.ok(firstMap?.kind === "plan");
  assert.equal(firstMap.version, 1);
  assert.deepEqual(wire.plan, {
    current: firstMap.id,
    position: null,
    visited: [],
  });

  await send(session, "m2", {
    kind: "message",
    text: "Please add TTL expiry first.",
  });
  await send(session, "m3", { kind: "message", text: "Looks good, go ahead." });
  wire = snapshot(session.view());
  const maps = wire.history.filter((item) => item.kind === "plan");
  assert.deepEqual(
    maps.map((item) => item.kind === "plan" && item.version),
    [1, 2]
  );
  assert.equal(
    wire.phase,
    "teach",
    "teaching begins with the first tagged question"
  );
  const predict = only(pending(session.view().record));
  const predictItem = wire.history.find(
    (item) => item.kind === "question" && item.id === predict
  );
  assert.ok(predictItem?.kind === "question");
  assert.deepEqual(
    predictItem.question.kind === "probe" && predictItem.question.tag,
    {
      nodeId: "ttl",
      type: "predict",
    }
  );
  assert.deepEqual(wire.plan?.position, "ttl");

  await send(session, "a2", answer(predict, ["one"]));
  const check = only(pending(session.view().record));
  wire = snapshot(session.view());
  const checkItem = wire.history.find(
    (item) => item.kind === "question" && item.id === check
  );
  assert.ok(
    checkItem?.kind === "question" && checkItem.question.kind === "probe"
  );
  assert.deepEqual(checkItem.question.tag, { nodeId: "ttl", type: "check" });
  await send(session, "a3", answer(check, ["many"]));
  assert.equal(scripted.remainingResponses(), 0);
  view = session.view();
  assert.equal(pending(view.record).length, 0);
  wire = snapshot(view);
  const answered = wire.history.filter((item) => item.kind === "question");
  assert.equal(answered.length, 3);
  assert.ok(
    answered.every(
      (item) => item.kind === "question" && item.answer && item.reveal
    )
  );

  const before = JSON.stringify(snapshot(session.view()));
  await sessions.close();
  const reopened = await start(
    t,
    [fauxAssistantMessage("Reopening must not infer.")],
    labs
  );
  const restored = await reopened.sessions.open(session.id);
  assert.equal(JSON.stringify(snapshot(restored.view())), before);
  assert.equal(reopened.scripted.remainingResponses(), 1);
});

test("an invalid map and an untagged or unknown-node question get correctable errors; the teacher retries in the same turn", async (t) => {
  const requests: Request[] = [];
  const steps = script(requests).slice(0, 3);
  const { sessions } = await start(t, [
    ...steps,
    respond(
      requests,
      "bad-map",
      fauxAssistantMessage(
        fauxToolCall(
          "plan_init",
          { mermaid: "graph TD\n  a --> b\n  b --> a" },
          { id: "bad" }
        ),
        toolUse
      )
    ),
    respond(
      requests,
      "good-map",
      fauxAssistantMessage(
        fauxToolCall("plan_init", { mermaid: mapA }, { id: "p1" }),
        toolUse
      )
    ),
    respond(requests, "present", fauxAssistantMessage("Here is the route.")),
    respond(
      requests,
      "unknown-node",
      fauxAssistantMessage(
        fauxToolCall("quiz", quiz("predict", "nowhere"), { id: "q2" }),
        toolUse
      )
    ),
    respond(
      requests,
      "untagged",
      fauxAssistantMessage(
        fauxToolCall("quiz", untagged(quiz("predict", "misses")), { id: "q3" }),
        toolUse
      )
    ),
    respond(
      requests,
      "retry",
      fauxAssistantMessage(
        fauxToolCall("quiz", quiz("predict", "misses"), { id: "q4" }),
        toolUse
      )
    ),
  ]);
  const session = await learning(sessions);
  await send(session, "m1", {
    kind: "message",
    text: "Teach me cache stampedes.",
  });
  await send(
    session,
    "a1",
    answer(only(pending(session.view().record)), ["many"])
  );
  assert.match(
    requests.find((r) => r.label === "good-map")?.last ?? "",
    patterns.cycle
  );
  assert.equal(session.view().record.plans.length, 1);
  await send(session, "m2", { kind: "message", text: "Go." });
  assert.match(
    requests.find((r) => r.label === "untagged")?.last ?? "",
    patterns.unknownNode
  );
  assert.match(
    requests.find((r) => r.label === "retry")?.last ?? "",
    patterns.toolError
  );
  const view = session.view().record;
  const open = only(view.questions.filter((state) => state.kind === "pending"));
  assert.equal(open.entry.face.nodeId, "misses");
});

test("a node removed by a later map keeps its historical questions, answers and reveals; a new tag for it is refused", async (t) => {
  const requests: Request[] = [];
  const renamed = "graph TD\n  basics[Cache basics] --> fix[Single flight]";
  const { labs, sessions } = await start(t, [
    ...script(requests).slice(0, 5),
    respond(
      requests,
      "predict-a",
      fauxAssistantMessage(
        fauxToolCall("quiz", quiz("predict", "expiry"), { id: "q2" }),
        toolUse
      )
    ),
    respond(
      requests,
      "rewrite",
      fauxAssistantMessage(
        fauxToolCall("plan_init", { mermaid: renamed }, { id: "p2" }),
        toolUse
      )
    ),
    respond(
      requests,
      "stale-tag",
      fauxAssistantMessage(
        fauxToolCall("quiz", quiz("check", "expiry"), { id: "q3" }),
        toolUse
      )
    ),
    respond(
      requests,
      "new-tag",
      fauxAssistantMessage(
        fauxToolCall("quiz", quiz("check", "basics"), { id: "q4" }),
        toolUse
      )
    ),
  ]);
  const session = await learning(sessions);
  await send(session, "m1", {
    kind: "message",
    text: "Cache stampedes, please.",
  });
  await send(
    session,
    "a1",
    answer(only(pending(session.view().record)), ["many"])
  );
  await send(session, "m2", { kind: "message", text: "Yes." });
  const historical = only(pending(session.view().record));
  await send(session, "a2", answer(historical, ["one"]));
  assert.match(
    requests.find((r) => r.label === "new-tag")?.last ?? "",
    patterns.missingNode
  );
  const check = (s: Session) => {
    const wire = snapshot(s.view());
    const old = wire.history.find(
      (item) => item.kind === "question" && item.id === historical
    );
    assert.ok(old?.kind === "question" && old.question.kind === "probe");
    assert.deepEqual(old.question.tag, { nodeId: "expiry", type: "predict" });
    assert.ok(old.answer && old.reveal);
    assert.equal(wire.plan?.position, "basics");
    assert.deepEqual(
      wire.history
        .filter((item) => item.kind === "plan")
        .map((item) => item.kind === "plan" && item.version),
      [1, 2]
    );
  };
  check(session);
  await sessions.close();
  const reopened = await start(t, [], labs);
  check(await reopened.sessions.open(session.id));
});

test("legacy selected-lab probes keep their terminal assessment, teacher_ready and refusals", async (t) => {
  const { scripted, sessions } = await start(t, [
    fauxAssistantMessage(
      fauxToolCall("probe_done", doneArgs, { id: "d" }),
      toolUse
    ),
    fauxAssistantMessage("Saved."),
    fauxAssistantMessage("A teacher must not run."),
  ]);
  const session = await sessions.create({
    createId: "legacy",
    lab: "cache-stampede",
    mechanics: "choice",
  });
  await send(session, "m1", { kind: "message", text: "Start this lab." });
  assert.equal(scripted.remainingResponses(), 1);
  const wire = snapshot(session.view());
  assert.equal(wire.continuation, "assessment-only");
  assert.equal(wire.phase, "plan");
  assert.deepEqual(
    await session.submit({ action: { kind: "continue" }, id: id("c") }),
    {
      kind: "refused",
      reason: "teacher-boundary",
    }
  );
});
