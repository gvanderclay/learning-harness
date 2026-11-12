import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import {
  type Context,
  createAssistantMessageEventStream,
} from "@earendil-works/pi-ai";
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  savedPreparations,
  type TranscriptEntry,
} from "@learning-harness/record";
import {
  guide,
  handleFrom,
  learnerHandleFrom,
  probeSession,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import { id, send, settled } from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const goal = "I want to understand single-flight caching.";

type ToolEntry = Extract<TranscriptEntry, { kind: "tool" }>;

function isProbePrepare(entry: TranscriptEntry): entry is ToolEntry {
  return entry.kind === "tool" && entry.message.toolName === "probe_prepare";
}

function readStep(path: string) {
  return fauxAssistantMessage(
    fauxToolCall("read", { path }, { id: "read" }),
    toolUse
  );
}

function prepareStep(context: Context) {
  return fauxAssistantMessage(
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

test("R2-B11: abort while a sourced commit awaits the current grant saves no accepted readiness", async (t) => {
  const source = await sourceFolder(t);
  const path = join(source, "guide.md");
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const prepareWithAbort: FauxResponseFactory = (context, streamOptions) => {
    streamOptions?.signal?.addEventListener("abort", () => aborted.resolve(), {
      once: true,
    });
    return prepareStep(context);
  };
  const started = await probeSession(t, {
    responses: [
      readStep(path),
      fauxAssistantMessage("Source saved."),
      // A tool-less reply right after a tool result stalls the probe, so the run nudges once
      // (stall.ts); this second reply ends it.
      fauxAssistantMessage("Ready to prepare."),
      prepareWithAbort,
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: goal });
  const realRead = started.folders.read.bind(started.folders);
  let armed = true;
  started.folders.read = async () => {
    if (armed) {
      armed = false;
      entered.resolve();
      await release.promise;
    }
    return realRead();
  };
  const submitted = started.session.submit({
    action: { kind: "message", text: "Prepare from the saved source." },
    id: id("prepare"),
  });
  await entered.promise;
  const aborting = started.session.abort();
  await aborted.promise;
  release.resolve();
  await aborting;
  assert.equal((await submitted).kind, "accepted");
  await settled(started.session);

  const view = started.session.view();
  const { entries } = view.record;
  const results = entries.filter(isProbePrepare);
  assert.equal(
    results.length,
    1,
    "the aborted commit produced one saved result"
  );
  assert.equal(
    results[0]?.message.isError,
    true,
    "an aborted unfinished preparation must not save an accepted result"
  );
  assert.equal(savedPreparations(entries).length, 0);
  assert.equal(view.record.turn.kind, "settled");
  if (view.record.turn.kind === "settled") {
    assert.equal(view.record.turn.outcome, "aborted");
  }
  assert.equal(started.scripted.remainingResponses(), 0);

  const first = await started.sessions.open(started.session.id);
  const second = await started.sessions.open(started.session.id);
  assert.equal(savedPreparations(first.view().record.entries).length, 0);
  assert.equal(savedPreparations(second.view().record.entries).length, 0);
  assert.equal(started.scripted.remainingResponses(), 0);
});

test("R2-B11 control: a brief accepted before Abort stays readiness after two reopens", async (t) => {
  const source = await sourceFolder(t);
  const path = join(source, "guide.md");
  let suspended: () => void = () => undefined;
  const startedThird = new Promise<void>((resolve) => {
    suspended = resolve;
  });
  let outer = 0;
  const started = await probeSession(t, {
    responses: [readStep(path), prepareStep],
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
          if (outer === 3) {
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
            suspended();
            return stream;
          }
        }
        return runtime.runtime.stream(model, context, streamOptions);
      },
    }),
  });
  const submitted = started.session.submit({
    action: { kind: "message", text: goal },
    id: id("goal"),
  });
  await startedThird;
  await started.session.abort();
  assert.equal((await submitted).kind, "accepted");
  await settled(started.session);
  const aborted = started.session.view();
  assert.equal(savedPreparations(aborted.record.entries).length, 1);
  assert.equal(aborted.recovery.kind, "reply-aborted");
  assert.equal(started.scripted.remainingResponses(), 0);

  const first = await started.sessions.open(started.session.id);
  const second = await started.sessions.open(started.session.id);
  assert.equal(savedPreparations(first.view().record.entries).length, 1);
  assert.equal(savedPreparations(second.view().record.entries).length, 1);
  assert.equal(second.view().record.questions.length, 0);
  assert.equal(started.scripted.remainingResponses(), 0);
});
