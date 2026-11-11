import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  type Context,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  decodeFile,
  type RecordView,
  repair,
  savedPreparations,
  savedReceipts,
} from "@learning-harness/record";
import { history } from "../src/history.ts";
import {
  briefIdFrom,
  guide,
  handleFrom,
  learnerHandleFrom,
  probeSession,
  receiptFrom,
  sourceFolder,
  startProbe,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import {
  afterEachSave,
  failSave,
  id,
  pending,
  record,
  send,
  sessionFile,
  settled,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const stem =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const options = [
  { label: "One", value: "one" },
  { label: "Many", value: "many" },
];
const explanation =
  "All concurrent misses reach the database without coordination.";

function readStep(path: string) {
  return fauxAssistantMessage(
    fauxToolCall("read", { path }, { id: "read" }),
    toolUse
  );
}

function prepareStep() {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_prepare",
        {
          action: "commit",
          brief: {
            anchors: [learnerHandleFrom(context)],
            coverage: { gaps: [], notes: [], supported: ["c1"] },
            criteria: [
              {
                ability: "Explain the stampede guard",
                evidence: [
                  {
                    end: guide.indexOf(";"),
                    handle: handleFrom(context),
                    start: 0,
                  },
                ],
                expectation: "Names the shared read.",
                id: "c1",
                mode: "sourced",
              },
            ],
            goal: "Understand single-flight caching.",
          },
          predecessor: null,
          targetRevision: targetRevisionFrom(context),
        } as never,
        { id: "prepare" }
      ),
      toolUse
    );
}

function checkStep() {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_question_check",
        {
          briefId: briefIdFrom(context),
          correctAnswer: "many",
          criterionId: "c1",
          evidence: [
            { end: guide.indexOf(";"), handle: handleFrom(context), start: 0 },
          ],
          explanation,
          options,
          question: stem,
          targetRevision: targetRevisionFrom(context),
          tool: "probe",
        } as never,
        { id: "check" }
      ),
      toolUse
    );
}

function cardStep() {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe",
        {
          correctAnswer: "many",
          explanation,
          options,
          question: stem,
          supportReceipt: receiptFrom(context),
        },
        { id: "card" }
      ),
      toolUse
    );
}

function journeyResponses(path: string) {
  return [
    readStep(path),
    prepareStep(),
    checkStep(),
    fauxAssistantMessage(
      JSON.stringify({
        reason: "The quoted sentence entails the question and key.",
        support: [1],
        verdict: "accept",
      })
    ),
    cardStep(),
  ];
}

function guidePath(source: string): string {
  return `${source}/guide.md`;
}

interface Facts {
  readonly cards: number;
  readonly pending: number;
  readonly preparations: number;
  readonly receipts: number;
  readonly used: number;
}

function cardsOf(view: RecordView): number {
  return view.entries.reduce(
    (total, entry) =>
      total + (entry.kind === "assistant" ? entry.questions.length : 0),
    0
  );
}

function usedOf(view: RecordView): number {
  return view.entries.flatMap((entry) =>
    entry.kind === "assistant"
      ? entry.message.content.filter(
          (block) =>
            block.type === "toolCall" &&
            (block.name === "probe" || block.name === "recall") &&
            (block.arguments as { supportReceipt?: string } | undefined)
              ?.supportReceipt !== undefined
        )
      : []
  ).length;
}

function factsOf(view: RecordView): Facts {
  return {
    cards: cardsOf(view),
    pending: pending(view).length,
    preparations: savedPreparations(view.entries).length,
    receipts: savedReceipts(view.entries).length,
    used: usedOf(view),
  };
}

function factsOfText(text: string): Facts {
  const file = decodeFile(JSON.parse(text));
  const view = {
    entries: file.entries,
    mechanics: file.mechanics,
    probePolicy: file.probePolicy ? "source-grounded" : "historical",
    questions: [],
  } as unknown as RecordView;
  const cards = cardsOf(view);
  return {
    cards,
    pending: cards,
    preparations: savedPreparations(file.entries).length,
    receipts: savedReceipts(file.entries).length,
    used: usedOf(view),
  };
}

function indexOfFact(
  snapshots: readonly string[],
  predicate: (facts: Facts) => boolean
): number {
  const index = snapshots.findIndex((text) => predicate(factsOfText(text)));
  assert.notEqual(index, -1, "journey snapshot missing");
  return index + 1;
}

async function captureSaves(
  t: Parameters<typeof startProbe>[0],
  source: string
) {
  const started = await startProbe(t, {
    responses: journeyResponses(guidePath(source)),
    sources: source,
  });
  const snapshots: string[] = [];
  const stop = afterEachSave(t, async (path) => {
    snapshots.push(await readFile(path, "utf8"));
  });
  const session = await started.sessions.createLearning({
    createId: "source-grounded-durability",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  stop();
  return { session, snapshots, started };
}

function branchResponses(source: string) {
  return journeyResponses(guidePath(source));
}

test("A8: save failure before or after the brief, receipt and card keeps exactly the saved authority", async (t) => {
  const source = await sourceFolder(t);
  const journey = await captureSaves(t, source);
  const briefAt = indexOfFact(
    journey.snapshots,
    (facts) => facts.preparations === 1
  );
  const receiptAt = indexOfFact(
    journey.snapshots,
    (facts) => facts.receipts === 1
  );
  const cardAt = indexOfFact(journey.snapshots, (facts) => facts.cards === 1);
  assert.ok(briefAt < receiptAt && receiptAt < cardAt);
  const boundaries = [
    ["brief", briefAt],
    ["check", receiptAt],
    ["card", cardAt],
  ] as const;
  for (const [label, at] of boundaries) {
    for (const outcome of ["unchanged", "unknown"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each subtest patches process-wide fs functions.
      await t.test(`${label} save (${outcome})`, async (st) => {
        const started = await startProbe(st, {
          responses: branchResponses(source),
          sources: source,
        });
        failSave(st, at, outcome);
        const session = await started.sessions.createLearning({
          createId: "source-grounded-durability",
          mechanics: "choice",
        });
        const feed = await session.watch();
        const events = record(feed);
        await session
          .submit({
            action: {
              kind: "message",
              text: "I want to understand single-flight caching.",
            },
            id: id("goal"),
          })
          .catch(() => undefined);
        const seen = await events;
        assert.equal(seen.at(-1)?.type, "error");
        await assert.rejects(session.watch());
        const reopened = await started.sessions.open(session.id);
        const survived = outcome === "unchanged" ? at - 2 : at - 1;
        const expected = factsOfText(journey.snapshots[survived] ?? "");
        const view = reopened.view();
        assert.deepEqual(
          factsOf(view.record),
          expected,
          `${label}/${outcome}: disk keeps exactly ${survived} saves`
        );
        assert.equal(
          view.recovery.kind,
          expected.cards > 0 ? "none" : "continue-required"
        );
        if (expected.receipts > 0 && expected.cards === 0) {
          assert.equal(expected.used, 0, "an unused receipt stays unused");
        }
        if (expected.cards === 1) {
          assert.equal(pending(view.record).length, 1);
          assert.equal(
            expected.used,
            1,
            "the card consumed exactly its receipt"
          );
        }
        const onDisk = new Set(history(view.record).map((item) => item.id));
        for (const event of seen) {
          if (event.type === "message_end") {
            assert.ok(
              onDisk.has(event.item.id),
              `${event.item.id} was published before it was saved`
            );
          }
        }
        const remaining = started.scripted.remainingResponses();
        await started.sessions.listLearning();
        const again = await started.sessions.open(session.id);
        const second = await again.watch();
        second.close();
        assert.equal(started.scripted.remainingResponses(), remaining);
        const file = decodeFile(
          JSON.parse(
            await readFile(sessionFile(started.labs, session.id), "utf8")
          )
        );
        const firstRepair = repair(file, Date.now());
        const secondRepair = repair(firstRepair.next, Date.now());
        assert.deepEqual(secondRepair.report, {
          addedHandoff: false,
          interrupted: [],
          reposed: [],
        });
        assert.equal(secondRepair.next, firstRepair.next);
        assert.equal(
          new Set(view.record.entries.map((entry) => entry.id)).size,
          view.record.entries.length
        );
      });
    }
  }
});

test("A8: a receipt saved before the failed card survives explicit continuation and is consumed by exactly one card", async (t) => {
  const source = await sourceFolder(t);
  const journey = await captureSaves(t, source);
  const cardAt = indexOfFact(journey.snapshots, (facts) => facts.cards === 1);
  const started = await startProbe(t, {
    responses: [...branchResponses(source), cardStep()],
    sources: source,
  });
  failSave(t, cardAt, "unchanged");
  const session = await started.sessions.createLearning({
    createId: "source-grounded-continue",
    mechanics: "choice",
  });
  const feed = await session.watch();
  const events = record(feed);
  await session
    .submit({
      action: {
        kind: "message",
        text: "I want to understand single-flight caching.",
      },
      id: id("goal"),
    })
    .catch(() => undefined);
  await events;
  const reopened = await started.sessions.open(session.id);
  const before = reopened.view();
  assert.equal(savedPreparations(before.record.entries).length, 1);
  assert.equal(savedReceipts(before.record.entries).length, 1);
  assert.equal(before.record.questions.length, 0);
  assert.equal(before.recovery.kind, "continue-required");
  assert.equal(started.scripted.remainingResponses(), 1);

  const outcome = await send(reopened, "continue", { kind: "continue" });
  assert.equal(outcome.kind, "accepted");
  const after = reopened.view();
  assert.equal(pending(after.record).length, 1);
  assert.equal(after.record.questions.length, 1);
  assert.equal(savedReceipts(after.record.entries).length, 1);
  assert.equal(usedOf(after.record), 1);
  assert.equal(started.scripted.remainingResponses(), 0);

  const second = await started.sessions.open(session.id);
  assert.deepEqual(factsOf(second.view().record), factsOf(after.record));
  const file = decodeFile(
    JSON.parse(await readFile(sessionFile(started.labs, session.id), "utf8"))
  );
  const firstRepair = repair(file, Date.now());
  const secondRepair = repair(firstRepair.next, Date.now());
  assert.deepEqual(secondRepair.report, {
    addedHandoff: false,
    interrupted: [],
    reposed: [],
  });
  assert.equal(secondRepair.next, firstRepair.next);
  assert.equal(
    new Set(after.record.entries.map((entry) => entry.id)).size,
    after.record.entries.length
  );
});

test("A8: aborting after the saved brief leaves the brief and no check or card", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  let startedThird: () => void = () => undefined;
  const suspended = new Promise<void>((resolve) => {
    startedThird = resolve;
  });
  let outer = 0;
  const started = await probeSession(t, {
    responses: [readStep(path), prepareStep()],
    sources: source,
    wrap: (runtime) => ({
      ...runtime.runtime,
      stream: (model, context, streamOptions) => {
        const [system] = context.messages;
        const checker =
          system?.role === "system" &&
          String(system.content).startsWith(
            "You check one proposed diagnostic question"
          );
        if (!checker) {
          outer += 1;
          if (outer >= 3) {
            const stream = createAssistantMessageEventStream();
            streamOptions?.signal?.addEventListener(
              "abort",
              () => {
                stream.push({
                  error: fauxAssistantMessage("", { stopReason: "aborted" }),
                  reason: "aborted",
                  type: "error",
                });
              },
              { once: true }
            );
            startedThird();
            return stream;
          }
        }
        return runtime.runtime.stream(model, context, streamOptions);
      },
    }),
  });
  const submitted = started.session.submit({
    action: {
      kind: "message",
      text: "I want to understand single-flight caching.",
    },
    id: id("goal"),
  });
  await suspended;
  await started.session.abort();
  assert.equal((await submitted).kind, "accepted");
  await settled(started.session);
  const view = started.session.view();
  assert.equal(view.recovery.kind, "reply-aborted");
  assert.equal(savedPreparations(view.record.entries).length, 1);
  assert.equal(savedReceipts(view.record.entries).length, 0);
  assert.equal(view.record.questions.length, 0);
  assert.equal(started.scripted.remainingResponses(), 0);
  const reopened = await started.sessions.open(started.session.id);
  assert.deepEqual(factsOf(reopened.view().record), factsOf(view.record));
  const file = decodeFile(
    JSON.parse(
      await readFile(sessionFile(started.labs, started.session.id), "utf8")
    )
  );
  const firstRepair = repair(file, Date.now());
  const secondRepair = repair(firstRepair.next, Date.now());
  assert.deepEqual(secondRepair.report, {
    addedHandoff: false,
    interrupted: [],
    reposed: [],
  });
});

test("A8: aborting after the saved receipt leaves it unused for an explicit continuation", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  let startedCard: () => void = () => undefined;
  const suspended = new Promise<void>((resolve) => {
    startedCard = resolve;
  });
  let outer = 0;
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      checkStep(),
      fauxAssistantMessage(
        JSON.stringify({
          reason: "The quoted sentence entails the question and key.",
          support: [1],
          verdict: "accept",
        })
      ),
      cardStep(),
    ],
    sources: source,
    wrap: (runtime) => ({
      ...runtime.runtime,
      stream: (model, context, streamOptions) => {
        const [system] = context.messages;
        const checker =
          system?.role === "system" &&
          String(system.content).startsWith(
            "You check one proposed diagnostic question"
          );
        if (!checker) {
          outer += 1;
          if (outer === 4) {
            const stream = createAssistantMessageEventStream();
            streamOptions?.signal?.addEventListener(
              "abort",
              () => {
                stream.push({
                  error: fauxAssistantMessage("", { stopReason: "aborted" }),
                  reason: "aborted",
                  type: "error",
                });
              },
              { once: true }
            );
            startedCard();
            return stream;
          }
        }
        return runtime.runtime.stream(model, context, streamOptions);
      },
    }),
  });
  const submitted = started.session.submit({
    action: {
      kind: "message",
      text: "I want to understand single-flight caching.",
    },
    id: id("goal"),
  });
  await suspended;
  await started.session.abort();
  assert.equal((await submitted).kind, "accepted");
  await settled(started.session);
  const aborted = started.session.view();
  assert.equal(aborted.recovery.kind, "reply-aborted");
  assert.equal(savedPreparations(aborted.record.entries).length, 1);
  assert.equal(savedReceipts(aborted.record.entries).length, 1);
  assert.equal(aborted.record.questions.length, 0);

  const resumed = await started.sessions.open(started.session.id);
  assert.equal(resumed.view().recovery.kind, "reply-aborted");
  const outcome = await send(resumed, "continue", { kind: "continue" });
  assert.equal(outcome.kind, "accepted");
  assert.equal(pending(resumed.view().record).length, 1);
  assert.equal(usedOf(resumed.view().record), 1);
  assert.equal(started.scripted.remainingResponses(), 0);
});

test("A8: a replay of a saved command and a repeated create start no model work and add one record", async (t) => {
  const source = await sourceFolder(t);
  const started = await startProbe(t, {
    responses: [fauxAssistantMessage("Started.")],
    sources: source,
  });
  const first = await started.sessions.createLearning({
    createId: "source-grounded-replay",
    mechanics: "choice",
  });
  const second = await started.sessions.createLearning({
    createId: "source-grounded-replay",
    mechanics: "choice",
  });
  assert.equal(second.id, first.id);
  assert.equal(second.view().record.probePolicy, "source-grounded");
  assert.equal(started.scripted.remainingResponses(), 1);
  const command = {
    action: { kind: "message", text: "I want to understand caches." },
    id: id("replay"),
  } as const;
  assert.equal((await first.submit(command)).kind, "accepted");
  await settled(first);
  assert.equal(started.scripted.remainingResponses(), 0);
  const replay = await first.submit(command);
  assert.equal(replay.kind, "accepted");
  assert.ok(replay.kind === "accepted" && replay.replay);
  assert.equal(started.scripted.remainingResponses(), 0);
  assert.equal(
    first
      .view()
      .record.entries.filter(
        (entry) => entry.kind === "user" && entry.origin === "learner"
      ).length,
    1
  );
});
