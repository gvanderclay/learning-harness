import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { test } from "node:test";
import {
  type Context,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { FauxRuntime } from "@learning-harness/models";
import {
  type RecordView,
  savedReceipts as receiptsOfView,
} from "@learning-harness/record";
import {
  decodedTextHash,
  type memoryFolders,
  type SourceReadDetails,
} from "@learning-harness/sources";
import { history } from "../src/history.ts";
import { catalogOf, resolveEvidence } from "../src/probe-evidence.ts";
import {
  briefIdFrom,
  guide,
  handleFrom,
  learnerHandleFrom,
  parseCheckPacket,
  probeSession,
  receiptFrom,
  refusalTexts,
  savedTool,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import { pending, send, settled } from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const stem =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const options = [
  { label: "One", value: "one" },
  { label: "Many", value: "many" },
];
const explanation =
  "All concurrent misses reach the database without coordination.";
const OUTSIDE = /outside the current allowed folders/u;
const READ_DENIED =
  /outside the allowed folders|no accessible allowed folders/u;
const MISSING = /ENOENT|no such file/iu;

function readCall(path: string) {
  return fauxToolCall("read", { path }, { id: "read" });
}

function prepareCall(context: Context) {
  return fauxToolCall(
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
  );
}

function checkCall(context: Context) {
  return fauxToolCall(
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
  );
}

function cardCall(context: Context) {
  return fauxToolCall(
    "probe",
    {
      correctAnswer: "many",
      explanation,
      options,
      question: stem,
      supportReceipt: receiptFrom(context),
    },
    { id: "card" }
  );
}

function readStep(path: string) {
  return fauxAssistantMessage(readCall(path), toolUse);
}

function prepareStep() {
  return (context: Context) =>
    fauxAssistantMessage(prepareCall(context), toolUse);
}

function checkStep() {
  return (context: Context) =>
    fauxAssistantMessage(checkCall(context), toolUse);
}

function accept(support = [1]) {
  return fauxAssistantMessage(
    JSON.stringify({
      reason: "The quoted sentence entails the question and key.",
      support,
      verdict: "accept",
    })
  );
}

function checkerRequests(
  wrap: { count: number },
  runtime: FauxRuntime
): ReturnType<NonNullable<Parameters<typeof probeSession>[1]["wrap"]>> {
  return {
    ...runtime.runtime,
    stream: (
      model: Parameters<typeof runtime.runtime.stream>[0],
      context: Parameters<typeof runtime.runtime.stream>[1],
      streamOptions: Parameters<typeof runtime.runtime.stream>[2]
    ) => {
      const [system] = context.messages;
      if (
        system?.role === "system" &&
        String(system.content).startsWith(
          "You check one proposed diagnostic question"
        )
      ) {
        wrap.count += 1;
      }
      return runtime.runtime.stream(model, context, streamOptions);
    },
  };
}

function receipts(view: RecordView) {
  return receiptsOfView(view.entries);
}

test("A9: revoking grants between a malformed checker reply and its repair refuses before the second request", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  let folders: ReturnType<typeof memoryFolders>;
  const counter = { count: 0 };
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      checkStep(),
      async () => {
        await folders.write({ folders: [] });
        return fauxAssistantMessage("not a JSON verdict");
      },
      accept(),
      fauxAssistantMessage("Stopped."),
    ],
    sources: source,
    wrap: (runtime) => checkerRequests(counter, runtime),
  });
  ({ folders } = started);
  await send(started.session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = started.session.view().record;
  assert.equal(counter.count, 1, "the repair must not spend a second request");
  assert.equal(receipts(view).length, 0);
  assert.equal(pending(view).length, 0);
  const check = view.entries.find(
    (entry) =>
      entry.kind === "tool" && entry.message.toolName === "probe_question_check"
  );
  assert.ok(check?.kind === "tool" && check.message.isError);
  assert.match(refusalTexts(view, "probe_question_check")[0] ?? "", OUTSIDE);
});

test("A9: a new sourced read and check are refused after grant removal, before any checker request", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  let folders: ReturnType<typeof memoryFolders>;
  const counter = { count: 0 };
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      async (context: Context) => {
        await folders.write({ folders: [] });
        return fauxAssistantMessage(
          [readCall(path), checkCall(context)],
          toolUse
        );
      },
      fauxAssistantMessage("Stopped."),
    ],
    sources: source,
    wrap: (runtime) => checkerRequests(counter, runtime),
  });
  ({ folders } = started);
  await send(started.session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = started.session.view().record;
  assert.equal(counter.count, 0);
  assert.equal(receipts(view).length, 0);
  assert.equal(pending(view).length, 0);
  assert.match(refusalTexts(view, "read")[0] ?? "", READ_DENIED);
  assert.match(refusalTexts(view, "probe_question_check")[0] ?? "", OUTSIDE);
});

test("A9: an issued receipt and its pending card stay usable after grant removal", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  let folders: ReturnType<typeof memoryFolders>;
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      checkStep(),
      accept(),
      async (context: Context) => {
        await folders.write({ folders: [] });
        return fauxAssistantMessage(cardCall(context), toolUse);
      },
      fauxAssistantMessage("Stopped."),
    ],
    sources: source,
  });
  ({ folders } = started);
  await send(started.session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const card = started.session.view().record;
  const [open] = pending(card);
  assert.ok(open);
  assert.equal(receipts(card).length, 1);
  await send(started.session, "answer", {
    answer: { confidence: 70, kind: "submit", values: ["many"] },
    kind: "answer",
    question: open,
  });
  const answered = started.session.view().record;
  const [state] = answered.questions;
  assert.equal(state?.kind, "answered");
  assert.equal(pending(answered).length, 0);
  assert.equal(receipts(answered).length, 1);
});

test("A9: a changed reread keeps the earlier snapshot, hash and quote authoritative", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  const changed =
    "Single-flight collapses concurrent misses into one database read; later readers wait for that read and reuse the computed value.\n";
  const oldQuote = guide.slice(0, guide.indexOf(";"));
  let packetQuote = "";
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      async () => {
        await writeFile(path, changed);
        return fauxAssistantMessage(readCall(path), toolUse);
      },
      checkStep(),
      (context: Context) => {
        const content = context.messages.at(-1)?.content;
        const packet = parseCheckPacket(
          typeof content === "string" ? content : ""
        );
        packetQuote = packet.support?.[0]?.quote ?? "";
        return accept();
      },
      fauxAssistantMessage("Stopped."),
    ],
    sources: source,
  });
  await send(started.session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = started.session.view().record;
  const reads = view.entries.filter(
    (entry) => entry.kind === "tool" && entry.message.toolName === "read"
  );
  assert.equal(reads.length, 2);
  const hashes = reads.map((entry) =>
    entry.kind === "tool"
      ? (entry.message.details as { provenance?: { snapshotHash?: string } })
          .provenance?.snapshotHash
      : undefined
  );
  assert.equal(hashes[0], decodedTextHash(guide));
  assert.equal(hashes[1], decodedTextHash(changed));
  const preparation = savedTool(
    view,
    "probe_prepare",
    (details) =>
      (details as { kind?: string } | undefined)?.kind === "probe-preparation"
  );
  assert.ok(preparation?.kind === "tool");
  const saved = preparation.message.details as {
    preparation: {
      criteria: readonly {
        evidence: readonly { quote?: string; snapshotHash?: string }[];
      }[];
    };
  };
  assert.equal(
    saved.preparation.criteria[0]?.evidence[0]?.snapshotHash,
    hashes[0]
  );
  assert.equal(saved.preparation.criteria[0]?.evidence[0]?.quote, oldQuote);
  assert.equal(packetQuote, oldQuote);
  assert.equal(receipts(view).length, 1);
});

test("A9: a deleted original keeps the saved text snapshot authoritative while a new read fails", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      async (context: Context) => {
        await rm(path);
        return fauxAssistantMessage(
          [readCall(path), checkCall(context)],
          toolUse
        );
      },
      accept(),
      fauxAssistantMessage("Stopped."),
    ],
    sources: source,
  });
  await send(started.session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = started.session.view().record;
  assert.equal(receipts(view).length, 1);
  assert.match(refusalTexts(view, "read")[0] ?? "", MISSING);
  assert.equal(
    history(view).filter((item) => item.kind === "source-read").length,
    1
  );
});

test("relative and absolute rereads retain canonical catalog targets, occurrence handles and resolvable citations in both layouts", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  await Promise.all(
    ([undefined, "event-anchored"] as const).map(async (contextLayout) => {
      const results = await Promise.all(
        ["guide.md", path].map(async (secondPath) => {
          const started = await probeSession(t, {
            ...(contextLayout ? { contextLayout } : {}),
            responses: [
              readStep(path),
              readStep(secondPath),
              fauxAssistantMessage("Stopped."),
            ],
            sources: source,
          });
          await send(started.session, "goal", {
            kind: "message",
            text: "I want to understand single-flight caching.",
          });
          const reopened = await started.sessions.open(started.session.id);
          const view = reopened.view().record;
          const reads = view.entries.filter(
            (entry) =>
              entry.kind === "tool" && entry.message.toolName === "read"
          );
          assert.equal(reads.length, 2);
          for (const entry of reads) {
            assert.ok(entry.kind === "tool");
            assert.equal(entry.message.isError, false);
            const details = entry.message
              .details as unknown as SourceReadDetails;
            assert.equal(details.provenance?.canonicalPath, path);
            assert.equal(
              details.provenance.snapshotHash,
              decodedTextHash(guide)
            );
          }
          const catalog = catalogOf(view).filter(
            (item) => item.kind === "text"
          );
          assert.deepEqual(
            catalog.map(({ handle, target }) => ({ handle, target })),
            [
              { handle: "s1", target: path },
              { handle: "s2", target: path },
            ]
          );
          const resolved = resolveEvidence(view, [
            { handle: "s1", lineEnd: 1, lineStart: 1 },
            { handle: "s2", lineEnd: 1, lineStart: 1 },
          ]);
          assert.ok("evidence" in resolved, JSON.stringify(resolved));
          assert.deepEqual(resolved.evidence.canonicalPaths, [path]);
          return {
            catalog: catalog.map(({ handle, target, label }) => ({
              handle,
              label,
              target,
            })),
            sources: resolved.evidence.evidence.map((item) => {
              assert.equal(item.kind, "text");
              assert.ok(item.kind === "text");
              const { canonicalPath, snapshotHash, quote, handle } = item;
              assert.equal(quote, guide.trimEnd());
              return { canonicalPath, handle, quote, snapshotHash };
            }),
          };
        })
      );
      assert.deepEqual(
        results[0],
        results[1],
        "relative+absolute has the same canonical evidence as absolute+absolute"
      );
    })
  );
});

test("A7: aborting while the checker stream is suspended issues no receipt and settles as aborted", async (t) => {
  const source = await sourceFolder(t);
  const path = `${source}/guide.md`;
  let startedChecker: () => void = () => undefined;
  const suspended = new Promise<void>((resolve) => {
    startedChecker = resolve;
  });
  const counter = { count: 0 };
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      prepareStep(),
      checkStep(),
      accept(),
      fauxAssistantMessage("Stopped."),
    ],
    sources: source,
    wrap: (runtime) => ({
      ...checkerRequests(counter, runtime),
      stream: (
        model: Parameters<typeof runtime.runtime.stream>[0],
        context: Parameters<typeof runtime.runtime.stream>[1],
        streamOptions: Parameters<typeof runtime.runtime.stream>[2]
      ) => {
        const [system] = context.messages;
        if (
          system?.role !== "system" ||
          !String(system.content).startsWith(
            "You check one proposed diagnostic question"
          )
        ) {
          return runtime.runtime.stream(model, context, streamOptions);
        }
        counter.count += 1;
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
        startedChecker();
        return stream;
      },
    }),
  });
  const submitted = started.session.submit({
    action: {
      kind: "message",
      text: "I want to understand single-flight caching.",
    },
    id: "goal" as never,
  });
  await suspended;
  await started.session.abort();
  assert.equal((await submitted).kind, "accepted");
  const view = started.session.view();
  assert.equal(counter.count, 1);
  assert.deepEqual(view.recovery.kind, "reply-aborted");
  assert.equal(receipts(view.record).length, 0);
  assert.equal(pending(view.record).length, 0);
  await settled(started.session);
});
