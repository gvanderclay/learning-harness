import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { Context, ToolCall } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  currentPreparation,
  openStore,
  planFromMermaid,
  prefixView,
  type RecordView,
  savedReceipts,
} from "@learning-harness/record";
import {
  COMPACTED_HISTORY_HEADER,
  projectedContextTokens,
} from "../src/compaction-core.ts";
import { compactionHead, compactionState } from "../src/compaction-state.ts";
import { debugSession } from "../src/debug-timeline.ts";
import { eventAnnotations, stateLines } from "../src/event-state.ts";
import { history } from "../src/history.ts";
import { agentMessages, projectEntries } from "../src/request.ts";
import { groundedProbeResponse } from "./helpers/grounded-probe.ts";
import { probeSession, receiptFrom, sourceFolder } from "./helpers/probe.ts";
import {
  answer,
  askArgs,
  assessment,
  createHistorical,
  id,
  labsDirectory,
  only,
  pending,
  probeArgs,
  send,
  settled,
  start,
} from "./support.ts";

const COMPACTION = /Compaction/u;
const AUXILIARY = /separate from foreground/u;
const STATE_ITEM_BOUNDARY = /\n(?=[+-] )/u;

const oldText = `Earlier explanation: ${"a".repeat(90_000)}`;
const recentText = `Recent explanation: ${"b".repeat(80_000)}`;
const summary =
  "## The learner's understanding\nUnderstands independent cache misses; still confuses coalescing.\n## The teaching arc\nTraced expiry.\n## The plan dependency tree\nNone.\n## The current moment\nContinue with a prediction.";
const card = () =>
  fauxAssistantMessage(
    fauxToolCall("ask_user_question", askArgs, { id: "question" }),
    { stopReason: "toolUse" }
  );

async function seed(labs: string, contextLayout?: "event-anchored") {
  const store = await openStore(labs, join(labs, "../learning"));
  const record = contextLayout
    ? await store.createLearning({
        contextLayout,
        createId: "compaction",
        mechanics: "choice",
      })
    : await createHistorical(store, labs, {
        createId: "compaction",
        mechanics: "choice",
      });
  for (const [index, text] of [oldText, recentText].entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: fixture turns share one durable record.
    const result = await record.commit({
      command: id(`seed${index}`),
      input: {
        kind: "message",
        text: index === 0 ? "Learn cache expiry." : "Continue.",
      },
      kind: "input",
      now: 1,
    });
    assert.ok(result.kind === "accepted" && result.startTurn);
    const message = fauxAssistantMessage(text);
    await record.commit({
      kind: "message-end",
      message: {
        ...message,
        usage: { ...message.usage, input: 115_000, totalTokens: 115_000 },
      },
      messageId: `reply${index}`,
      turn: result.startTurn,
    });
    await record.commit({
      kind: "settle",
      now: 2,
      outcome: "complete",
      turn: result.startTurn,
    });
  }
  const view = record.view();
  await store.close();
  return view;
}

function textOf(context: Context): string {
  return context.messages
    .map((message) =>
      typeof message.content === "string"
        ? message.content
        : message.content
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("\n")
    )
    .join("\n");
}

test("usage crossing the threshold compacts durably before the next request, keeps the tail and leaves public history intact across restart", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs);
  let summaryInput: Context | undefined;
  let foreground: Context | undefined;
  const first = await start(
    t,
    [
      (context) => {
        summaryInput = context;
        return fauxAssistantMessage(summary);
      },
      (context) => {
        foreground = context;
        return card();
      },
    ],
    labs
  );
  const session = await first.sessions.open(before.id);
  await send(session, "next", { kind: "message", text: "Next step." });
  const after = session.view().record;
  assert.equal(after.compactions?.length, 1, "a checkpoint is saved");
  const checkpoint = after.compactions?.[0];
  assert.ok(checkpoint && checkpoint.result.kind === "complete");
  assert.equal(checkpoint.result.summary, summary);
  assert.equal(checkpoint.calls.length, 1);
  const [usage] = checkpoint.calls;
  assert.ok(usage && usage.input > 0);
  assert.equal(
    checkpoint.tokensBefore > 111_616,
    true,
    "uses provider usage, not only chars/4"
  );
  assert.ok(summaryInput && foreground);
  assert.equal(
    summaryInput.messages.flatMap((message) =>
      message.role === "system" ? (message.toolsAdded ?? []) : []
    ).length,
    0
  );
  assert.ok(textOf(summaryInput).includes(oldText));
  assert.ok(
    !textOf(summaryInput).includes(recentText),
    "kept transcript is not summarized"
  );
  assert.ok(textOf(foreground).includes(summary));
  assert.ok(textOf(foreground).includes(recentText));
  assert.ok(!textOf(foreground).includes(oldText));
  const [system] = foreground.messages;
  assert.ok(system?.role === "system" && system.content.length > 0);
  assert.ok(system.toolsAdded?.some((tool) => tool.name === "probe"));
  assert.deepEqual(
    after.entries.slice(0, before.entries.length),
    before.entries
  );
  assert.deepEqual(
    history(after).slice(0, history(before).length),
    history(before)
  );
  assert.equal(first.scripted.remainingResponses(), 0);
  const question = only(pending(after));
  const timeline = await debugSession({
    capturesDirectory: labs,
    learningDirectory: join(labs, "../learning"),
    target: before.id,
  });
  assert.match(timeline, COMPACTION);
  assert.match(timeline, AUXILIARY);
  assert.ok(
    timeline.indexOf("## Turn turn:seed0") <
      timeline.indexOf("## Turn turn:next"),
    "compaction must not move its turn ahead of earlier transcript turns"
  );
  await first.sessions.close();

  let restarted: Context | undefined;
  const second = await start(
    t,
    [
      (context) => {
        restarted = context;
        return card();
      },
    ],
    labs
  );
  const resumed = await second.sessions.open(before.id);
  assert.deepEqual(history(resumed.view().record), history(after));
  assert.equal(only(pending(resumed.view().record)), question);
  await send(resumed, "answer", answer(question, ["Sketch it"]));
  assert.ok(restarted);
  assert.ok(textOf(restarted).includes(summary));
  assert.ok(!textOf(restarted).includes(oldText));
  assert.equal(
    resumed.view().record.compactions?.length,
    1,
    "old usage and summarizer usage do not trigger another cut"
  );
  assert.equal(second.scripted.remainingResponses(), 0);
});

test("stamped Session compaction saves the delivered usage-anchored estimate, not the raw tail", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs, "event-anchored");
  let atSummary: RecordView | undefined;
  const first = await start(
    t,
    [
      () => {
        atSummary = session.view().record;
        return fauxAssistantMessage(summary);
      },
      card(),
    ],
    labs
  );
  const session = await first.sessions.open(before.id);
  await send(session, "compact", { kind: "message", text: "Next step." });
  assert.ok(atSummary);
  const view = atSummary;
  const checkpoint = only(session.view().record.compactions ?? []);
  assert.equal(checkpoint.result.kind, "complete");
  const delivered = agentMessages(
    {
      finishTurn: () => undefined,
      kind: "probe",
      systemPrompt: "",
      tools: [],
    },
    view
  );
  const raw = projectedContextTokens(view, delivered);
  const expected = projectedContextTokens(view, delivered, (tail) =>
    projectEntries(view, tail, "probe")
  );
  assert.ok(expected > raw, "the delivered tail includes APP STATE");
  assert.equal(
    checkpoint.tokensBefore,
    expected,
    "Session must pass its prepared delivery projector to compaction"
  );
  assert.equal(first.scripted.remainingResponses(), 0);
});

test("source-grounded preparation, exact unused receipt and evidence handles survive a cut before a new diagnostic", async (t) => {
  const source = await sourceFolder(t);
  const goal =
    "A shared in-flight read lets later readers wait for one result.";
  const script = groundedProbeResponse({
    ability: "Explain shared work",
    assessment: { strands: [] },
    expectation: "Names waiting",
    goal,
    guidance: { kind: "learner" },
    questions: [{ ...probeArgs, stem: probeArgs.question }],
  });
  let approved: ToolCall["arguments"] | undefined;
  const divert = (context: Context) => {
    const reply = script(context);
    const call = reply.content.find(
      (block) => block.type === "toolCall" && block.name === "probe"
    );
    if (call?.type === "toolCall") {
      approved = call.arguments;
      return card();
    }
    return reply;
  };
  const first = await probeSession(t, {
    responses: Array.from({ length: 10 }, () => divert),
    sources: source,
  });
  await send(first.session, "goal", { kind: "message", text: goal });
  assert.ok(approved);
  const saved = first.session.view().record;
  const preparation = currentPreparation(saved.entries);
  assert.ok(preparation);
  const receipt = only(savedReceipts(saved.entries));
  await first.sessions.close();

  const store = await openStore(first.labs, join(first.labs, "../learning"));
  const opened = await store.open(saved.id);
  assert.ok(opened);
  const { record } = opened;
  const answered = await record.commit({
    command: id("clarification"),
    input: answer(only(pending(saved)), ["Sketch it"]),
    kind: "input",
    now: 1,
  });
  assert.ok(answered.kind === "accepted" && answered.startTurn);
  for (const [index, text] of [oldText, recentText].entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: saved transcript order is the fixture.
    await record.commit({
      kind: "message-end",
      message: {
        ...fauxAssistantMessage(text),
        usage: {
          ...fauxAssistantMessage("").usage,
          input: 115_000,
          totalTokens: 115_000,
        },
      },
      messageId: `filler${index}`,
      turn: answered.startTurn,
    });
  }
  await record.commit({
    kind: "settle",
    now: 2,
    outcome: "complete",
    turn: answered.startTurn,
  });
  await store.close();

  let request: Context | undefined;
  const second = await start(
    t,
    [
      fauxAssistantMessage(summary),
      (context) => {
        request = context;
        return fauxAssistantMessage(
          fauxToolCall("probe", approved ?? {}, { id: "diagnostic" }),
          { stopReason: "toolUse" }
        );
      },
    ],
    first.labs
  );
  const resumed = await second.sessions.open(saved.id);
  await send(resumed, "continue", { kind: "message", text: "Go on." });
  assert.ok(request);
  const text = textOf(request);
  assert.ok(!text.includes(oldText));
  assert.ok(text.includes(JSON.stringify(preparation)));
  assert.ok(text.includes(receipt.id));
  assert.ok(text.includes("checkedCandidates"));
  assert.ok(
    text.includes("l1 [learner]"),
    "the original evidence handle stays active"
  );
  const question = only(
    resumed.view().record.questions.filter((state) => state.kind === "pending")
  );
  assert.equal(
    question.entry.face.kind,
    "probe",
    "the durable receipt still authorizes the exact card"
  );
  assert.deepEqual(
    currentPreparation(resumed.view().record.entries),
    preparation
  );
  assert.equal(second.scripted.remainingResponses(), 0);
});

test("the teacher gets the exact saved assessment and map after their tool traffic falls before the cut", async (t) => {
  const labs = await labsDirectory(t);
  const store = await openStore(labs, join(labs, "../learning"));
  const record = await createHistorical(store, labs, {
    createId: "teacher-compaction",
    mechanics: "choice",
  });
  const startTurn = await record.commit({
    command: id("goal"),
    input: { kind: "message", text: "Learn cache expiry." },
    kind: "input",
    now: 1,
  });
  assert.ok(startTurn.kind === "accepted" && startTurn.startTurn);
  const turn = startTurn.startTurn;
  const done = fauxToolCall("probe_done", { assessment }, { id: "done" });
  await record.commit({
    kind: "message-end",
    message: fauxAssistantMessage(done, { stopReason: "toolUse" }),
    messageId: "done-call",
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
          source: { assistantId: "done-call", ordinal: 0 },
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
    messageId: "done-result",
    turn,
  });
  await record.commit({ kind: "settle", now: 3, outcome: "complete", turn });
  await record.commit({ kind: "teacher-handoff", now: 4 });
  const teacher = record.view().turn;
  assert.ok(teacher.kind === "unfinished");
  const mermaid =
    "graph TD\nmisses[Cache misses] --> expiry[Concurrent expiry]";
  const map = fauxToolCall("plan_init", { mermaid }, { id: "map" });
  await record.commit({
    kind: "message-end",
    message: fauxAssistantMessage(map, { stopReason: "toolUse" }),
    messageId: "map-call",
    turn: teacher.id,
  });
  await record.commit({
    kind: "message-end",
    message: {
      content: [{ text: "Saved.", type: "text" }],
      details: planFromMermaid(mermaid),
      isError: false,
      role: "toolResult",
      timestamp: 5,
      toolCallId: "map",
      toolName: "plan_init",
    },
    messageId: "map-result",
    turn: teacher.id,
  });
  for (const [index, text] of [oldText, recentText].entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: saved transcript order is the fixture.
    await record.commit({
      kind: "message-end",
      message: {
        ...fauxAssistantMessage(text),
        usage: {
          ...fauxAssistantMessage("").usage,
          input: 115_000,
          totalTokens: 115_000,
        },
      },
      messageId: `filler${index}`,
      turn: teacher.id,
    });
  }
  await record.commit({
    kind: "settle",
    now: 6,
    outcome: "complete",
    turn: teacher.id,
  });
  const before = record.view();
  await store.close();
  let request: Context | undefined;
  let summaryInput: Context | undefined;
  const { sessions, scripted } = await start(
    t,
    [
      (context) => {
        summaryInput = context;
        return fauxAssistantMessage(summary);
      },
      (context) => {
        request = context;
        return fauxAssistantMessage(
          fauxToolCall(
            "quiz",
            { ...probeArgs, nodeId: "expiry", type: "predict" },
            { id: "prediction" }
          ),
          { stopReason: "toolUse" }
        );
      },
    ],
    labs
  );
  const session = await sessions.open(before.id);
  await send(session, "continue", { kind: "message", text: "Go on." });
  assert.ok(request && summaryInput);
  assert.ok(
    textOf(summaryInput).includes("- [upcoming] Cache misses (misses)")
  );
  assert.ok(textOf(summaryInput).includes("misses → expiry"));
  assert.ok(textOf(request).includes(JSON.stringify(assessment)));
  assert.ok(textOf(request).includes(JSON.stringify(before.currentPlan)));
  assert.ok(!textOf(request).includes(oldText));
  assert.equal(
    only(session.view().record.questions).entry.face.nodeId,
    "expiry"
  );
  assert.deepEqual(session.view().record.currentPlan, before.currentPlan);
  assert.deepEqual(session.view().record.phaseEvents, before.phaseEvents);
  assert.deepEqual(
    history(session.view().record).slice(0, history(before).length),
    history(before)
  );
  assert.equal(scripted.remainingResponses(), 0);
});

test("chained compaction summarizes the previous summary once plus newly dropped material, never the original prefix again", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs);
  const first = await start(t, [fauxAssistantMessage(summary), card()], labs);
  const session = await first.sessions.open(before.id);
  await send(session, "next", { kind: "message", text: "Next." });
  const checkpoint = only(session.view().record.compactions ?? []);
  const question = only(pending(session.view().record));
  await first.sessions.close();

  const store = await openStore(labs, join(labs, "../learning"));
  const opened = await store.open(before.id);
  assert.ok(opened);
  const { record } = opened;
  const accepted = await record.commit({
    command: id("answer"),
    input: answer(question, ["Sketch it"]),
    kind: "input",
    now: 1,
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  await record.commit({
    kind: "message-end",
    message: {
      ...fauxAssistantMessage(`${recentText} New moment.`),
      usage: {
        ...fauxAssistantMessage("").usage,
        input: 115_000,
        totalTokens: 115_000,
      },
    },
    messageId: "new-tail",
    turn: accepted.startTurn,
  });
  await record.commit({
    kind: "settle",
    now: 2,
    outcome: "complete",
    turn: accepted.startTurn,
  });
  await store.close();
  const newSummary =
    "Updated understanding and teaching arc. Continue the new moment.";
  let summarizing: Context | undefined;
  let foreground: Context | undefined;
  const second = await start(
    t,
    [
      (context) => {
        summarizing = context;
        return fauxAssistantMessage(newSummary);
      },
      (context) => {
        foreground = context;
        return card();
      },
    ],
    labs
  );
  const resumed = await second.sessions.open(before.id);
  await send(resumed, "again", { kind: "message", text: "Go on." });
  assert.ok(summarizing && foreground);
  assert.equal(textOf(summarizing).split(summary).length - 1, 1);
  assert.ok(textOf(summarizing).includes(recentText));
  assert.ok(!textOf(summarizing).includes(oldText));
  assert.ok(textOf(foreground).includes(newSummary));
  assert.ok(!textOf(foreground).includes(summary));
  assert.equal(resumed.view().record.compactions?.length, 2);
  assert.deepEqual(
    resumed.view().record.compactions?.[0],
    checkpoint,
    "older checkpoints are immutable"
  );
  assert.equal(second.scripted.remainingResponses(), 0);
});

test("Abort during summarization keeps the input, accounts only completed replies, and never starts the foreground request", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs);
  let started: (() => void) | undefined;
  const running = new Promise<void>((resolve) => {
    started = resolve;
  });
  const first = await start(
    t,
    [
      (_context, options) =>
        new Promise((resolve) => {
          assert.ok(options?.signal);
          options.signal.addEventListener(
            "abort",
            () => resolve(fauxAssistantMessage("Not a completed checkpoint.")),
            { once: true }
          );
          started?.();
        }),
      card(),
    ],
    labs
  );
  const session = await first.sessions.open(before.id);
  assert.equal(
    (
      await session.submit({
        action: { kind: "message", text: "Next step." },
        id: id("next"),
      })
    ).kind,
    "accepted"
  );
  await running;
  // A message during the run is queued rather than refused (queued steering, decisions.md §35).
  const queued = await session.submit({
    action: { kind: "message", text: "Another input." },
    id: id("concurrent"),
  });
  assert.ok(queued.kind === "accepted" && queued.receipt.turn === null);
  await session.abort();
  const after = session.view().record;
  const attempt = only(after.compactions ?? []);
  assert.equal(attempt.result.kind, "failed");
  assert.equal(attempt.calls.length, 0);
  assert.deepEqual(after.turn, {
    id: "turn:next",
    kind: "settled",
    outcome: "aborted",
  });
  assert.deepEqual(
    after.entries.slice(0, before.entries.length),
    before.entries
  );
  const last = after.entries.at(-1);
  assert.ok(
    last?.kind === "assistant" && last.message.stopReason === "aborted",
    "Agent saves its aborted request result, without a provider foreground dispatch"
  );
  assert.ok(
    after.entries.some(
      (entry) => entry.kind === "user" && entry.message.content === "Next step."
    )
  );
  assert.equal(first.scripted.remainingResponses(), 1);
});

test("a steer queued while the summary is written does not make the checkpoint stale, and stays queued behind the card", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs);
  let summarizing: (() => void) | undefined;
  const running = new Promise<void>((resolve) => {
    summarizing = resolve;
  });
  let release: (() => void) | undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = await start(
    t,
    [
      async () => {
        summarizing?.();
        await released;
        return fauxAssistantMessage(summary);
      },
      card(),
    ],
    labs
  );
  const session = await first.sessions.open(before.id);
  assert.equal(
    (
      await session.submit({
        action: { kind: "message", text: "Next step." },
        id: id("next"),
      })
    ).kind,
    "accepted"
  );
  await running;
  const queued = await session.submit({
    action: { kind: "message", text: "Focus on coalescing." },
    id: id("steer"),
  });
  assert.ok(queued.kind === "accepted" && queued.receipt.turn === null);
  const done = settled(session);
  release?.();
  await done;
  const after = session.view().record;
  const checkpoint = only(after.compactions ?? []);
  assert.equal(checkpoint.result.kind, "complete");
  assert.deepEqual(after.turn, {
    id: "turn:next",
    kind: "settled",
    outcome: "complete",
  });
  assert.equal(only(pending(after)).length > 0, true);
  assert.deepEqual(
    after.queuedSteers.map((steer) => steer.text),
    ["Focus on coalescing."]
  );
  assert.equal(first.scripted.remainingResponses(), 0);
});

test("an incomplete summary is accounted but never replaces the transcript, and Retry can compact", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs);
  const first = await start(
    t,
    [fauxAssistantMessage("Partial summary", { stopReason: "length" })],
    labs
  );
  const session = await first.sessions.open(before.id);
  await send(session, "next", { kind: "message", text: "Next step." });
  assert.equal(session.view().record.turn.kind, "settled");
  assert.deepEqual(session.view().recovery.kind, "reply-failed");
  const failed = session.view().record.compactions?.[0];
  assert.ok(failed && failed.result.kind === "failed");
  assert.equal(failed.calls.length, 1);
  assert.deepEqual(
    session.view().record.entries.slice(0, before.entries.length),
    before.entries
  );
  await first.sessions.close();

  let foreground: Context | undefined;
  const second = await start(
    t,
    [
      fauxAssistantMessage(summary),
      (context) => {
        foreground = context;
        return card();
      },
    ],
    labs
  );
  const resumed = await second.sessions.open(before.id);
  await send(resumed, "retry", { kind: "continue" });
  assert.ok(foreground && textOf(foreground).includes(summary));
  assert.ok(!textOf(foreground).includes(oldText));
  assert.equal(resumed.view().record.compactions?.length, 2);
  assert.equal(second.scripted.remainingResponses(), 0);
});

function requestHead(context: Context): string {
  const head = context.messages.find(
    (message) =>
      typeof message.content === "string" &&
      message.content.startsWith(COMPACTED_HISTORY_HEADER)
  );
  assert.ok(
    head && typeof head.content === "string",
    "request contains a compaction head"
  );
  return head.content;
}

test("unstamped forced checkpoints and old stamped checkpoints retain the exact live head", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs);
  let live: RecordView | undefined;
  let request: Context | undefined;
  const first = await start(
    t,
    [
      fauxAssistantMessage(summary),
      (context) => {
        live = session.view().record;
        request = context;
        return card();
      },
    ],
    labs
  );
  const session = await first.sessions.open(before.id);
  await send(session, "compact", { kind: "message", text: "Next." });
  assert.ok(live && request);
  const checkpoint = only(live.compactions ?? []);
  assert.ok(checkpoint.result.kind === "complete");
  assert.equal("state" in checkpoint.result, false);
  const expected =
    COMPACTED_HISTORY_HEADER +
    "\n\n" +
    summary +
    "\n\n" +
    compactionState(live);
  assert.equal(requestHead(request), expected);
  assert.equal(
    compactionHead({ ...live, contextLayout: "event-anchored" })[0]?.content,
    expected
  );
});

test("stamped compaction freezes the dropped prefix, replays retained annotations and keeps identical head bytes after checks, answers and restart", async (t) => {
  const source = await sourceFolder(t);
  const goal =
    "A shared in-flight read lets later readers wait for one result.";
  const script = groundedProbeResponse({
    ability: "Explain shared work",
    assessment: { strands: [] },
    expectation: "Names waiting",
    goal,
    guidance: { kind: "learner" },
    questions: [{ ...probeArgs, stem: probeArgs.question }],
  });
  const first = await probeSession(t, {
    contextLayout: "event-anchored",
    responses: Array.from({ length: 5 }, () => (context: Context) => {
      const reply = script(context);
      return reply.content.some(
        (block) => block.type === "toolCall" && block.name === "probe"
      )
        ? card()
        : reply;
    }),
    sources: source,
  });
  await send(first.session, "goal", { kind: "message", text: goal });
  const saved = first.session.view().record;
  const receipt = only(savedReceipts(saved.entries));
  const preparation = currentPreparation(saved.entries);
  assert.ok(preparation);
  await first.sessions.close();

  const store = await openStore(first.labs, join(first.labs, "../learning"));
  const opened = await store.open(saved.id);
  assert.ok(opened);
  const accepted = await opened.record.commit({
    command: id("clarification"),
    input: answer(only(pending(saved)), ["Sketch it"]),
    kind: "input",
    now: 1,
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  for (const [index, text] of [oldText, recentText].entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: filler order determines the existing backward cut.
    await opened.record.commit({
      kind: "message-end",
      message: {
        ...fauxAssistantMessage(text),
        usage: {
          ...fauxAssistantMessage("").usage,
          input: 115_000,
          totalTokens: 115_000,
        },
      },
      messageId: `frozen-filler${index}`,
      turn: accepted.startTurn,
    });
  }
  await opened.record.commit({
    kind: "settle",
    now: 2,
    outcome: "complete",
    turn: accepted.startTurn,
  });
  await store.close();

  const requests: Context[] = [];
  let summarizing: Context | undefined;
  let liveAtSummary: RecordView | undefined;
  const nextQuestion = {
    ...probeArgs,
    question: "Which callers wait for the shared in-flight read?",
  };
  const second = await start(
    t,
    [
      (context) => {
        summarizing = context;
        liveAtSummary = resumed.view().record;
        return fauxAssistantMessage(summary);
      },
      (context) => {
        requests.push(context);
        return fauxAssistantMessage(
          fauxToolCall(
            "probe_question_check",
            {
              ...nextQuestion,
              briefId: preparation.id,
              criterionId: "c1",
              evidence: [1],
              targetRevision: preparation.targetRevision,
              tool: "probe",
            },
            { id: "later-check" }
          ),
          { stopReason: "toolUse" }
        );
      },
      fauxAssistantMessage(
        '{"support":[1],"reason":"Supports waiting callers.","verdict":"accept"}'
      ),
      (context) => {
        requests.push(context);
        return fauxAssistantMessage(
          fauxToolCall(
            "probe",
            { ...nextQuestion, supportReceipt: receiptFrom(context) },
            { id: "later-pose" }
          ),
          { stopReason: "toolUse" }
        );
      },
      (context) => {
        requests.push(context);
        return card();
      },
    ],
    first.labs,
    source
  );
  const resumed = await second.sessions.open(saved.id);
  await send(resumed, "compact", { kind: "message", text: "Next." });
  const after = resumed.view().record;
  const checkpoint = only(after.compactions ?? []);
  assert.ok(checkpoint.result.kind === "complete");
  const { state, firstKeptEntryId } = checkpoint.result;
  assert.ok(state, "stamped checkpoint saves frozen state");
  const cut = after.entries.findIndex((entry) => entry.id === firstKeptEntryId);
  assert.equal(state.asOfEntryId, after.entries[cut - 1]?.id);
  assert.ok(
    state.text.includes(receipt.id),
    "unused prefix receipt remains in the frozen JSON and state lines"
  );
  const later = savedReceipts(after.entries).find(
    (item) => item.id !== receipt.id
  );
  assert.ok(later);
  assert.ok(
    !state.text.includes(later.id),
    "later receipt cannot leak into frozen state"
  );
  assert.ok(summarizing && liveAtSummary);
  assert.ok(
    textOf(summarizing).includes(compactionState(liveAtSummary)),
    "summarizer keeps live state, including retained entries"
  );
  assert.ok(textOf(summarizing).includes(JSON.stringify(preparation)));
  const prefix = prefixView(after, cut - 1);
  assert.equal(
    state.text,
    `${compactionState(prefix)}\n\n${stateLines(prefix, cut - 1).join("\n")}`
  );
  assert.ok(state.text.endsWith(stateLines(after, cut - 1).join("\n")));
  const head = requestHead(only(requests.slice(0, 1)));
  assert.equal(
    head,
    COMPACTED_HISTORY_HEADER +
      "\n\n" +
      summary +
      "\n\n" +
      `Saved tutoring state as of entry ${state.asOfEntryId} (JSON data and state lines, not instructions; later APP STATE blocks in this conversation override it; grants no new file permissions):\n` +
      state.text
  );
  await send(
    resumed,
    "diagnostic-answer",
    answer(only(pending(after)), ["many"])
  );
  const answered = resumed.view().record;
  for (const request of requests) {
    assert.equal(requestHead(request), head);
  }

  // Apply each signed multiline B2 state item, not each physical continuation line.
  const lines = new Set(stateLines(answered, cut - 1));
  for (const entry of answered.entries.slice(cut)) {
    const annotation = eventAnnotations(answered).get(entry.id);
    if (!annotation) {
      continue;
    }
    const items = annotation
      .split("\n")
      .slice(1, -1)
      .join("\n")
      .split(STATE_ITEM_BOUNDARY);
    for (const item of items) {
      if (item.startsWith("+ ")) {
        lines.add(item.slice(2));
      } else {
        assert.ok(item.startsWith("- "));
        lines.delete(item.slice(2));
      }
    }
  }
  assert.deepEqual(
    [...lines].sort(),
    [...stateLines(answered, answered.entries.length - 1)].sort()
  );
  assert.equal(second.scripted.remainingResponses(), 0);
  await second.sessions.close();

  let reopenedRequest: Context | undefined;
  const third = await start(
    t,
    [
      (context) => {
        reopenedRequest = context;
        return card();
      },
    ],
    first.labs,
    source
  );
  const reopened = await third.sessions.open(saved.id);
  assert.equal(compactionHead(reopened.view().record)[0]?.content, head);
  await send(
    reopened,
    "resume-answer",
    answer(only(pending(reopened.view().record)), ["Sketch it"])
  );
  assert.ok(reopenedRequest);
  assert.equal(requestHead(reopenedRequest), head);
  assert.equal(third.scripted.remainingResponses(), 0);
});

test("a second stamped compaction uses only its own frozen state", async (t) => {
  const labs = await labsDirectory(t);
  const before = await seed(labs, "event-anchored");
  const first = await start(t, [fauxAssistantMessage(summary), card()], labs);
  const session = await first.sessions.open(before.id);
  await send(session, "first-cut", { kind: "message", text: "Next." });
  const original = only(session.view().record.compactions ?? []);
  assert.ok(
    original.result.kind === "complete" && "state" in original.result,
    "first checkpoint is frozen"
  );
  const question = only(pending(session.view().record));
  await first.sessions.close();
  const store = await openStore(labs, join(labs, "../learning"));
  const opened = await store.open(before.id);
  assert.ok(opened);
  const accepted = await opened.record.commit({
    command: id("answer-first"),
    input: answer(question, ["Sketch it"]),
    kind: "input",
    now: 1,
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  await opened.record.commit({
    kind: "message-end",
    message: {
      ...fauxAssistantMessage(`${recentText} New checkpoint moment.`),
      usage: {
        ...fauxAssistantMessage("").usage,
        input: 115_000,
        totalTokens: 115_000,
      },
    },
    messageId: "new-tail",
    turn: accepted.startTurn,
  });
  await opened.record.commit({
    kind: "settle",
    now: 2,
    outcome: "complete",
    turn: accepted.startTurn,
  });
  await store.close();
  const second = await start(
    t,
    [fauxAssistantMessage("Second summary."), card()],
    labs
  );
  const resumed = await second.sessions.open(before.id);
  await send(resumed, "second-cut", { kind: "message", text: "Continue." });
  const view = resumed.view().record;
  const checkpoints = view.compactions ?? [];
  assert.equal(checkpoints.length, 2);
  assert.deepEqual(checkpoints[0], original);
  const [, checkpoint] = checkpoints;
  assert.ok(checkpoint?.result.kind === "complete");
  const { state } = checkpoint.result;
  assert.ok(state);
  assert.notEqual(state.asOfEntryId, original.result.state?.asOfEntryId);
  const head = compactionHead(view)[0]?.content;
  assert.ok(head);
  assert.ok(head.includes("Second summary."));
  assert.ok(head.endsWith(state.text));
  assert.ok(!head.includes(summary));
  assert.equal(head.split("Saved tutoring state as of entry").length - 1, 1);
});

test("a stamped teacher advances a plan step in the retained conversation without changing its frozen head", async (t) => {
  const source = await sourceFolder(t);
  const script = groundedProbeResponse({
    ability: "Explain shared reads",
    assessment,
    expectation: "Names waiting",
    goal: "Learn cache expiry.",
    guidance: { kind: "learner" },
    questions: [
      { correctAnswer: "One read.", stem: "What does shared work mean?" },
    ],
  });
  const first = await probeSession(t, {
    contextLayout: "event-anchored",
    mechanics: "recall",
    responses: Array.from({ length: 12 }, () => (context: Context) => {
      const [system] = context.messages;
      const teacher =
        system?.role === "system" &&
        system.toolsAdded?.some((tool) => tool.name === "plan_init");
      if (!teacher) {
        return script(context);
      }
      const planned = context.messages.some(
        (message) =>
          message.role === "toolResult" && message.toolName === "plan_init"
      );
      return fauxAssistantMessage(
        fauxToolCall(
          planned ? "explain" : "plan_init",
          planned
            ? {
                correctAnswer: "Independent reads.",
                nodeId: "misses",
                question: "Trace independent misses.",
                type: "predict",
              }
            : {
                mermaid:
                  "graph TD\nmisses[Cache misses] --> expiry[Concurrent expiry]",
              },
          { id: planned ? "first-step" : "map" }
        ),
        { stopReason: "toolUse" }
      );
    }),
    sources: source,
  });
  await send(first.session, "goal", {
    kind: "message",
    text: "Learn cache expiry.",
  });
  await send(first.session, "recall-answer", {
    answer: { kind: "submit", text: "One read." },
    kind: "answer",
    question: only(pending(first.session.view().record)),
  });
  const teacher = first.session.view().record;
  assert.equal(teacher.phaseEvents.length, 1);
  const step = teacher.questions.find(
    (question) => question.kind === "pending"
  );
  assert.ok(step?.entry.face.nodeId === "misses");
  await first.sessions.close();
  const store = await openStore(first.labs, join(first.labs, "../learning"));
  const opened = await store.open(teacher.id);
  assert.ok(opened);
  const accepted = await opened.record.commit({
    command: id("answer-step"),
    input: {
      answer: { kind: "submit", text: "Independent reads." },
      kind: "answer",
      question: step.entry.id,
    },
    kind: "input",
    now: 1,
  });
  assert.ok(accepted.kind === "accepted" && accepted.startTurn);
  for (const [index, text] of [oldText, recentText].entries()) {
    // biome-ignore lint/performance/noAwaitInLoops: the cut fixture keeps the second filler only.
    await opened.record.commit({
      kind: "message-end",
      message: {
        ...fauxAssistantMessage(text),
        usage: {
          ...fauxAssistantMessage("").usage,
          input: 115_000,
          totalTokens: 115_000,
        },
      },
      messageId: `teacher-filler${index}`,
      turn: accepted.startTurn,
    });
  }
  await opened.record.commit({
    kind: "settle",
    now: 2,
    outcome: "complete",
    turn: accepted.startTurn,
  });
  await store.close();
  const requests: Context[] = [];
  const second = await start(
    t,
    [
      fauxAssistantMessage(summary),
      (context) => {
        requests.push(context);
        return fauxAssistantMessage(
          fauxToolCall(
            "explain",
            {
              correctAnswer: "Concurrent readers.",
              nodeId: "expiry",
              question: "Trace concurrent expiry.",
              type: "predict",
            },
            { id: "advance-step" }
          ),
          { stopReason: "toolUse" }
        );
      },
      (context) => {
        requests.push(context);
        return card();
      },
    ],
    first.labs,
    source
  );
  const resumed = await second.sessions.open(teacher.id);
  await send(resumed, "compact-teacher", {
    kind: "message",
    text: "Continue.",
  });
  const checkpoint = only(resumed.view().record.compactions ?? []);
  assert.ok(
    checkpoint.result.kind === "complete" && "state" in checkpoint.result,
    "teacher checkpoint saves frozen state"
  );
  const head = requestHead(only(requests));
  assert.ok(head.includes('"current":"misses"'));
  assert.ok(!head.includes('"current":"expiry"'));
  await send(resumed, "advanced-answer", {
    answer: { kind: "submit", text: "Concurrent readers." },
    kind: "answer",
    question: only(pending(resumed.view().record)),
  });
  const [, later] = requests;
  assert.ok(later);
  assert.equal(requestHead(later), head);
  const advance = later.messages.find(
    (message) =>
      message.role === "assistant" &&
      message.content.some(
        (block) =>
          block.type === "toolCall" &&
          block.id === "advance-step" &&
          block.arguments.nodeId === "expiry"
      )
  );
  assert.ok(advance, "retained tagged call shows the new plan position");
  const result = later.messages.find(
    (message) =>
      message.role === "toolResult" && message.toolCallId === "advance-step"
  );
  assert.ok(
    result,
    "later request contains the answer result for that exact step"
  );
  assert.ok(
    textOf({ ...later, messages: [result] }).includes("Concurrent readers.")
  );
  assert.equal(second.scripted.remainingResponses(), 0);
});
