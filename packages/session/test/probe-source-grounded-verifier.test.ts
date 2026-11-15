import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import {
  type Context,
  getCurrentSystemPrompt,
  type Usage,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import {
  type FauxRuntime,
  faux,
  type ModelRuntime,
} from "@learning-harness/models";
import {
  savedPreparations,
  savedReceipts,
  type TranscriptEntry,
} from "@learning-harness/record";
import { debugSession } from "../src/debug-timeline.ts";
import { eventAnnotations } from "../src/event-state.ts";
import {
  CHECK_PACKET_BYTES,
  checkPacket,
  runVerifier,
} from "../src/probe-verifier.ts";
import {
  briefIdFrom,
  learnerHandleFrom,
  parseCheckPacket,
  probeSession,
  receiptFrom,
  refusalTexts,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import {
  historical,
  labsDirectory,
  promptsDirectory,
  send,
  startSessions,
} from "./support.ts";

/** SGP-C2 correctness regressions: B4, B6, B7, B8/F1, B9 and R3. */

const TOOL_USE = { stopReason: "toolUse" } as const;
const GOAL =
  "A shared in-flight operation lets later callers wait for one result.";
const CHECKER_PROMPT = "You check one proposed diagnostic question";
const HISTORICAL_PDF_DESCRIPTION =
  "Read a learner-provided PDF on your behalf (triage, targeted extraction, visual page reading for equations and diagrams when the model supports images) and return a brief with page citations. Use it when the learner gives you a PDF path and you need its CONTENT for the lesson. The brief returns as this tool's awaited result. For quick looks at plain text files, use read instead. Only the learner's allowed folders are readable and protected-location denials apply; use ls to discover allowed folders.";
const HISTORICAL_PDF_PATH =
  "Path to the learner's PDF (relative or absolute), exactly as they gave it.";
const DISCOVERED_PDF_PATH =
  "Path to a permitted PDF (relative or absolute): the learner's own path or one you discovered inside the allowed folders.";
const DISCOVERED_PDF_DESCRIPTION =
  "Read a PDF from the learner's allowed folders on your behalf (triage, targeted extraction, visual page reading for equations and diagrams when the model supports images) and return a brief with page citations. Use it when the learner gives you a PDF path or you discover a relevant permitted PDF and you need its CONTENT for the lesson. The brief returns as this tool's awaited result. For quick looks at plain text files, use read instead. Only the learner's allowed folders are readable and protected-location denials apply; use ls to discover allowed folders.";
const SELECT_ONE = /select at least one/u;
const AT_MOST_SIX = /At most 6 support spans/u;
const VERBATIM = /does not occur verbatim/u;
const MISSING_INDEX = /support index that does not exist/u;
const OVERSIZE = /exceeds 32768 bytes/u;
const LEARNER_LONG = /longer than 2000 characters/u;
const GAP_LONG = /at most 500 characters/u;
const INCOMPLETE = /completed|length/u;
const OTHER_REPAIR = /Fix the stated reason, then check again\./u;
const REJECT_VERDICT = /Question check verdict: reject\./u;
const REPAIR = /Your previous reply could not be used/u;
const RETURN_ONLY_JSON = /Return only the JSON object for this packet\./u;
const OVER_BY_ONE = /is 32769 UTF-8 bytes/u;
const UNAVAILABLE_ASSOCIATION = /Foreground request association: unavailable/gu;
const ASSOCIATION = /Foreground request association: /gu;
const CANDIDATE = {
  correctAnswer: "wait",
  explanation: "They wait for the shared result.",
  options: [
    { label: "Wait", value: "wait" },
    { label: "Duplicate", value: "dup" },
  ],
  question: "What do later callers do?",
} as const;

function usage(input: number, output: number, reasoning?: number): Usage {
  return {
    cacheRead: 0,
    cacheWrite: 0,
    cost: {
      cacheRead: 0,
      cacheWrite: 0,
      input: 0,
      output: 0,
      total: 0,
    },
    input,
    output,
    ...(reasoning === undefined ? {} : { reasoning }),
    totalTokens: input + output,
  };
}

function preparation(
  context: Context,
  options: {
    readonly coverage?: { readonly gaps?: string[]; readonly notes?: string[] };
    readonly goal?: string;
    readonly quote?: string;
  } = {}
) {
  return fauxAssistantMessage(
    fauxToolCall(
      "probe_prepare",
      {
        action: "commit",
        brief: {
          anchors: [learnerHandleFrom(context)],
          coverage: options.coverage ?? {},
          criteria: [
            {
              ability: "Explain shared work",
              evidence: [
                {
                  handle: learnerHandleFrom(context),
                  quote: options.quote ?? GOAL,
                },
              ],
              expectation: "Names waiting",
              id: "c1",
              mode: "sourced",
            },
          ],
          goal: options.goal ?? "Understand shared work.",
        },
        predecessor: null,
        targetRevision: targetRevisionFrom(context),
      },
      { id: "prep" }
    ),
    TOOL_USE
  );
}

function checkCall(
  context: Context,
  id: string,
  evidence: readonly { readonly handle: string; readonly quote: string }[] = [
    { handle: learnerHandleFrom(context), quote: GOAL },
  ]
) {
  return fauxToolCall(
    "probe_question_check",
    {
      briefId: briefIdFrom(context),
      criterionId: "c1",
      evidence,
      targetRevision: targetRevisionFrom(context),
      tool: "probe",
      ...CANDIDATE,
    },
    { id }
  );
}

function verdict(
  support: readonly number[],
  options: {
    readonly reason?: string;
    readonly reporter?: Usage;
    readonly stopReason?: "pending" | "length" | "toolUse" | "stop";
    readonly verdict?: "accept" | "reject" | "uncertain";
  } = {}
) {
  const message = fauxAssistantMessage(
    JSON.stringify({
      reason: options.reason ?? "Supported.",
      support,
      verdict: options.verdict ?? "accept",
    }),
    options.stopReason === undefined ? {} : { stopReason: options.stopReason }
  );
  if (options.reporter) {
    message.usage = options.reporter;
  }
  return message;
}

/** Test-only adapter: the faux provider estimates token usage itself, so replace the
 * completed message usage with known values for checker and/or foreground requests. */
function usageWrap(
  scripted: FauxRuntime,
  checkerUsages: readonly Usage[]
): ModelRuntime {
  let index = 0;
  return {
    ...scripted.runtime,
    stream: (model, context, options) => {
      const system = String(context.messages[0]?.content ?? "");
      if (!system.includes(CHECKER_PROMPT)) {
        return scripted.runtime.stream(model, context, options);
      }
      const injected = checkerUsages[index] ?? checkerUsages.at(-1);
      index += 1;
      return (async function* () {
        const source = await scripted.runtime.stream(model, context, options);
        for await (const event of source) {
          if (event.type === "done" && injected !== undefined) {
            yield {
              ...event,
              message: {
                ...event.message,
                usage: structuredClone(injected),
              },
            };
          } else {
            yield event;
          }
        }
      })() as never;
    },
  };
}

function counting(counts: { checker: number; foreground: number }) {
  return (scripted: FauxRuntime): ModelRuntime => ({
    ...scripted.runtime,
    stream: (model, context, options) => {
      const system = String(context.messages[0]?.content ?? "");
      if (system.includes(CHECKER_PROMPT)) {
        counts.checker += 1;
      } else {
        counts.foreground += 1;
      }
      return scripted.runtime.stream(model, context, options);
    },
  });
}

function toolsOf(context: Context) {
  const [system] = context.messages;
  return system?.role === "system" ? (system.toolsAdded ?? []) : [];
}

function pdfPath(
  tools: readonly { readonly name: string; readonly parameters?: unknown }[]
) {
  const pdf = tools.find((tool) => tool.name === "pdf");
  const parameters = pdf?.parameters as
    | { properties?: { path?: { description?: string } } }
    | undefined;
  return parameters?.properties?.path?.description;
}

function checkEntries(entries: readonly TranscriptEntry[]) {
  return entries.filter(
    (entry): entry is Extract<TranscriptEntry, { kind: "tool" }> =>
      entry.kind === "tool"
  );
}

test("B4: four checker requests complete in one run and a cold reopen keeps them without model work", async (t) => {
  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(
          [0, 1, 2, 3].map((index) => checkCall(context, `check-${index}`)),
          TOOL_USE
        ),
      verdict([1]),
      verdict([1]),
      verdict([1]),
      verdict([1]),
      fauxAssistantMessage("Checked."),
      // A tool-less reply right after a tool result stalls the probe, so the run nudges once
      // (stall.ts); the second reply exhausts redirection and offers Try again.
      fauxAssistantMessage("Still checked."),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const checks = checkEntries(view.record.entries).filter(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.equal(checks.length, 4);
  assert.ok(checks.every((entry) => !entry.message.isError));
  assert.equal(counts.checker, 4);
  // Three scripted steps plus the reply to the stall nudge.
  assert.equal(counts.foreground, 4);
  assert.equal(savedReceipts(view.record.entries).length, 4);
  assert.equal(view.record.questions.length, 0);
  assert.ok(view.record.turn.kind === "settled");
  assert.equal(view.record.turn.outcome, "stalled");
  assert.equal(view.recovery.kind, "reply-stalled");
  assert.equal(started.scripted.remainingResponses(), 0);

  await started.sessions.close();
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/sgp-reopen-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const reopenedFaux = faux([]);
  let reopenedCalls = 0;
  const reopened = await startSessions({
    labsDirectory: started.labs,
    models: {
      ...reopenedFaux.runtime,
      stream: (model, context, options) => {
        reopenedCalls += 1;
        return reopenedFaux.runtime.stream(model, context, options);
      },
    },
    pdf: {
      modelDirectory: join(privateRoot, "pdf-models"),
      storeDirectory: join(privateRoot, "pdf-store"),
    },
    promptsDirectory,
    sources: { folders: started.folders, protectedRoots: [] },
  });
  t.after(() => reopened.close());
  const session = await reopened.open(started.session.id);
  const reopenedView = session.view();
  const { turn } = reopenedView.record;
  assert.equal(reopenedCalls, 0, "reopen performs no model work or reset");
  assert.equal(reopenedView.recovery.kind, "reply-stalled");
  assert.ok(turn.kind === "settled");
  assert.equal(turn.outcome, "stalled");
  assert.equal(savedReceipts(reopenedView.record.entries).length, 4);
  assert.equal(
    reopenedView.record.entries.filter(
      (entry) =>
        entry.kind === "tool" &&
        entry.message.toolName === "probe_question_check"
    ).length,
    4
  );
});

test("B4: a mixed batch completes every checker request in the same run", async (t) => {
  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(
          [0, 1, 2].map((index) => checkCall(context, `check-${index}`)),
          TOOL_USE
        ),
      verdict([1]),
      verdict([1]),
      verdict([1]),
      (context: Context) =>
        fauxAssistantMessage(
          [
            checkCall(context, "check-again"),
            fauxToolCall("ls", {}, { id: "list" }),
          ],
          TOOL_USE
        ),
      verdict([1]),
      fauxAssistantMessage("Checked."),
      // A tool-less reply right after a tool result stalls the probe, so the run nudges once
      // (stall.ts); the second reply exhausts redirection and offers Try again.
      fauxAssistantMessage("Still checked."),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const tools = checkEntries(view.record.entries);
  const listed = tools.find((entry) => entry.message.toolName === "ls");
  assert.ok(
    listed && !listed.message.isError,
    "the non-terminating tool still ran"
  );
  const checks = tools.filter(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.equal(checks.length, 4);
  assert.ok(checks.every((entry) => !entry.message.isError));
  assert.equal(counts.checker, 4);
  // Four scripted steps plus the reply to the stall nudge.
  assert.equal(counts.foreground, 5);
  assert.equal(savedReceipts(view.record.entries).length, 4);
  assert.equal(view.record.questions.length, 0);
  assert.ok(view.record.turn.kind === "settled");
  assert.equal(view.record.turn.outcome, "stalled");
  assert.equal(view.recovery.kind, "reply-stalled");
  assert.equal(started.scripted.remainingResponses(), 0);
});

function revisedCheck(context: Context, id: string, question: string) {
  return fauxToolCall(
    "probe_question_check",
    {
      briefId: briefIdFrom(context),
      criterionId: "c1",
      evidence: [{ handle: learnerHandleFrom(context), quote: GOAL }],
      targetRevision: targetRevisionFrom(context),
      tool: "probe",
      ...CANDIDATE,
      question,
    },
    { id }
  );
}

function cardCall(context: Context) {
  return fauxToolCall(
    "probe",
    { ...CANDIDATE, supportReceipt: receiptFrom(context) },
    { id: "card" }
  );
}

test("A7: one explicit run sends more than three checker requests, repairs and revises, then publishes one checked card", async (t) => {
  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  let repairRequest = "";
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check-a"), TOOL_USE),
      fauxAssistantMessage("not a JSON verdict"),
      (context: Context) => {
        const last = context.messages.at(-1);
        repairRequest = typeof last?.content === "string" ? last.content : "";
        return verdict([], {
          reason: "Not supported.",
          verdict: "reject",
        });
      },
      (context: Context) =>
        fauxAssistantMessage(
          revisedCheck(context, "check-b", `${CANDIDATE.question} Revised?`),
          TOOL_USE
        ),
      verdict([], { reason: "Still not supported.", verdict: "reject" }),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check-c"), TOOL_USE),
      verdict([1]),
      (context: Context) => fauxAssistantMessage(cardCall(context), TOOL_USE),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const checks = checkEntries(view.record.entries).filter(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.match(
    repairRequest,
    REPAIR,
    "the second auxiliary request is the structural repair"
  );
  assert.equal(counts.checker, 4, "four actual auxiliary requests were sent");
  assert.equal(counts.foreground, 5);
  assert.equal(checks.length, 3);
  const [firstCheck, secondCheck, lastCheck] = checks;
  assert.ok(firstCheck);
  assert.ok(firstCheck.message.isError);
  assert.ok(secondCheck);
  assert.ok(secondCheck.message.isError);
  assert.ok(lastCheck && !lastCheck.message.isError);
  assert.equal(
    (firstCheck.message.details as { calls?: readonly unknown[] }).calls
      ?.length,
    2,
    "the repaired check accounts for both completed requests"
  );
  assert.equal(
    (lastCheck.message.details as { kind?: string }).kind,
    "probe-question-check"
  );
  assert.equal(savedReceipts(view.record.entries).length, 1);
  assert.equal(view.record.questions.length, 1);
  assert.equal(view.record.questions[0]?.entry.face.kind, "probe");
  assert.ok(view.record.turn.kind === "settled");
  assert.equal(view.record.turn.outcome, "complete");
  assert.equal(view.recovery.kind, "none");
  assert.equal(
    started.scripted.remainingResponses(),
    0,
    "the run ended at the one card with no learner Continue"
  );
});

test("A7: a mixed batch with a source tool still allows later checker requests past three", async (t) => {
  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(
          [
            fauxToolCall("ls", {}, { id: "list" }),
            checkCall(context, "check-a"),
          ],
          TOOL_USE
        ),
      verdict([1]),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check-b"), TOOL_USE),
      verdict([1]),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check-c"), TOOL_USE),
      verdict([1]),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check-d"), TOOL_USE),
      verdict([1]),
      (context: Context) => fauxAssistantMessage(cardCall(context), TOOL_USE),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const tools = checkEntries(view.record.entries);
  const listed = tools.find((entry) => entry.message.toolName === "ls");
  assert.ok(listed && !listed.message.isError);
  const checks = tools.filter(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.equal(counts.checker, 4);
  assert.equal(counts.foreground, 6);
  assert.equal(checks.length, 4);
  assert.ok(checks.every((entry) => !entry.message.isError));
  assert.equal(view.record.questions.length, 1);
  assert.equal(view.record.questions[0]?.entry.face.kind, "probe");
  assert.ok(view.record.turn.kind === "settled");
  assert.equal(view.record.turn.outcome, "complete");
  assert.equal(view.recovery.kind, "none");
  assert.equal(started.scripted.remainingResponses(), 0);
});

test("B6: completed checker usage and model identity are saved privately once", async (t) => {
  const source = await sourceFolder(t);
  const checkerUsage = usage(11, 7);
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check"), TOOL_USE),
      verdict([1]),
      fauxAssistantMessage("Checked."),
    ],
    sources: source,
    wrap: (scripted) => usageWrap(scripted, [checkerUsage]),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const entries = checkEntries(view.record.entries);
  const check = entries.find(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.ok(check);
  const details = check.message.details as {
    calls?: unknown;
    model?: unknown;
    receipt?: { model?: unknown; usage?: unknown };
  };
  assert.deepEqual(details.calls, [checkerUsage]);
  assert.deepEqual(details.model, {
    api: started.scripted.runtime.model.api,
    id: started.scripted.runtime.model.id,
    provider: started.scripted.runtime.model.provider,
    thinking: started.scripted.runtime.thinking,
  });
  const [firstCall] = details.calls as Usage[];
  assert.ok(firstCall);
  assert.equal(
    "reasoning" in firstCall,
    false,
    "an unreported reasoning counter stays absent"
  );
  assert.equal(
    check.message.usage,
    undefined,
    "no AgentToolResult foreground usage"
  );
  assert.equal(details.receipt?.usage, undefined);
  assert.equal(details.receipt?.model, undefined);
  assert.equal(
    entries.filter((entry) => {
      const value = entry.message.details as { calls?: unknown } | undefined;
      return Array.isArray(value?.calls);
    }).length,
    1,
    "usage is attached to exactly one saved result"
  );
  const requesting = view.record.entries.find(
    (entry) =>
      entry.kind === "assistant" &&
      entry.message.content.some(
        (block) =>
          block.type === "toolCall" && block.name === "probe_question_check"
      )
  );
  assert.ok(requesting && requesting.kind === "assistant");
  assert.notDeepEqual(
    requesting.message.usage,
    checkerUsage,
    "checker usage is never folded into the foreground assistant message"
  );
  assert.equal(typeof requesting.message.usage.input, "number");
});

test("B6: repairs and rejections keep each completed checker request's usage", async (t) => {
  const source = await sourceFolder(t);
  const malformedUsage = usage(5, 2);
  const rejectionUsage = usage(9, 4);
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check"), TOOL_USE),
      fauxAssistantMessage("not a JSON verdict"),
      verdict([], {
        reason: "Not supported.",
        verdict: "reject",
      }),
      fauxAssistantMessage("No usable diagnostic."),
    ],
    sources: source,
    wrap: (scripted) => usageWrap(scripted, [malformedUsage, rejectionUsage]),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const check = checkEntries(view.record.entries).find(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.ok(check);
  assert.ok(check.message.isError);
  const details = check.message.details as {
    calls?: unknown;
    model?: unknown;
  };
  assert.deepEqual(details.calls, [malformedUsage, rejectionUsage]);
  assert.ok(details.model);
  assert.equal(savedReceipts(view.record.entries).length, 0);
});

test("B7: checker capture uses the saved occurrence and foreground timeline correlation survives", async (t) => {
  const source = await sourceFolder(t);
  const capture = await mkdtemp(resolve(".scratch/tmp/sgp-c2-capture-"));
  t.after(() => rm(capture, { force: true, recursive: true }));
  const started = await probeSession(t, {
    debugCaptureDirectory: capture,
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "same"), TOOL_USE),
      verdict([1]),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "same"), TOOL_USE),
      verdict([1]),
      fauxAssistantMessage("Checked."),
    ],
    sources: source,
    wrap: (scripted) => ({
      ...scripted.runtime,
      stream: (model, context, options) => {
        options?.onPayload?.(
          { input: context.messages, model: model.id },
          model
        );
        return scripted.runtime.stream(model, context, options);
      },
    }),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const checkBatches = view.record.entries.filter(
    (entry) =>
      entry.kind === "assistant" &&
      entry.message.content.some(
        (block) =>
          block.type === "toolCall" && block.name === "probe_question_check"
      )
  );
  assert.equal(checkBatches.length, 2);
  const occurrences = checkBatches.map((entry) =>
    JSON.stringify([entry.id, 0])
  );
  assert.notEqual(occurrences[0], occurrences[1]);
  const events = (
    await readFile(join(capture, view.record.id, "events.jsonl"), "utf8")
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const starts = events.filter(
    (event) => event.ctx === "probe-checker" && event.note === "request start"
  );
  assert.equal(starts.length, 2);
  assert.deepEqual(
    starts.map((event) => event.toolCall),
    occurrences
  );
  for (const event of starts) {
    assert.equal(typeof event.toolCall, "string");
    const parsed = JSON.parse(String(event.toolCall)) as unknown[];
    assert.equal(parsed.length, 2);
    assert.ok(
      checkBatches.some((entry) => entry.id === parsed[0]),
      "the checker names a saved assistant occurrence, not the raw provider id"
    );
  }
  const receipts = savedReceipts(view.record.entries);
  assert.equal(receipts.length, 2);
  for (const [index, receipt] of receipts.entries()) {
    const occurrence = occurrences[index];
    assert.ok(occurrence);
    assert.ok(receipt.id.includes(String(JSON.parse(occurrence)[0])));
  }
  const timeline = await debugSession({
    capturesDirectory: capture,
    labsDirectory: started.labs,
    target: view.record.id,
  });
  assert.equal(
    (timeline.match(UNAVAILABLE_ASSOCIATION) ?? []).length,
    0,
    "auxiliary checker rows are excluded from foreground correlation"
  );
  assert.equal(
    (timeline.match(ASSOCIATION) ?? []).length,
    view.record.entries.filter((entry) => entry.kind === "assistant").length
  );
});

async function supportCase(t: TestContext, selected: number) {
  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  let delivered: number | undefined;
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) => {
        const handle = learnerHandleFrom(context);
        const evidence = Array.from({ length: selected }, () => ({
          handle,
          quote: GOAL,
        }));
        return fauxAssistantMessage(
          checkCall(context, "check", evidence),
          TOOL_USE
        );
      },
      (context: Context) => {
        const last = context.messages.at(-1);
        const packet = parseCheckPacket(
          typeof last?.content === "string" ? last.content : ""
        );
        delivered = packet.support?.length;
        return verdict([Math.max(1, selected)]);
      },
      fauxAssistantMessage("No checker was sent; stopped."),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  return {
    counts,
    delivered,
    receipts: savedReceipts(view.record.entries).length,
    refusals: refusalTexts(view.record, "probe_question_check"),
  };
}

test("B8: selected support is bounded at six before any packet or auxiliary call", async (t) => {
  const none = await supportCase(t, 0);
  assert.equal(none.counts.checker, 0);
  assert.equal(none.receipts, 0);
  assert.match(none.refusals[0] ?? "", SELECT_ONE);

  const one = await supportCase(t, 1);
  assert.equal(one.counts.checker, 1);
  assert.equal(one.delivered, 1);
  assert.equal(one.receipts, 1);

  const six = await supportCase(t, 6);
  assert.equal(six.counts.checker, 1);
  assert.equal(six.delivered, 6);
  assert.equal(six.receipts, 1);

  const seven = await supportCase(t, 7);
  assert.equal(seven.counts.checker, 0);
  assert.equal(seven.delivered, undefined);
  assert.equal(seven.receipts, 0);
  assert.match(seven.refusals[0] ?? "", AT_MOST_SIX);

  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  const missing = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(
          checkCall(context, "check", [
            {
              handle: learnerHandleFrom(context),
              quote: "not in the learner message",
            },
          ]),
          TOOL_USE
        ),
      fauxAssistantMessage("No checker was sent."),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(missing.session, "goal", { kind: "message", text: GOAL });
  assert.equal(counts.checker, 0);
  assert.match(
    refusalTexts(missing.session.view().record, "probe_question_check")[0] ??
      "",
    VERBATIM
  );
});

test("B8: verdict indices use the delivered set and oversize packets fail before IO", async () => {
  const item = {
    handle: "l1",
    id: "learner:l1:0-4",
    kind: "learner" as const,
    quote: "fact",
    target: "learner message",
  };
  const criterion = {
    ability: "a",
    evidence: [item],
    expectation: "e",
    id: "c1",
    mode: "sourced" as const,
  };
  const question = {
    askedAt: 0,
    face: { kind: "recall" as const, text: "q" },
    id: "q" as never,
    key: { committedAnswer: "answer", kind: "recall" as const },
    source: { assistantId: "a", ordinal: 0 },
  };
  const packet = checkPacket({
    criterion,
    evidence: [item],
    goal: "g",
    question,
    tool: "recall",
  });
  assert.ok("packet" in packet);
  const scripted = faux([verdict([2]), verdict([2])]);
  const result = await runVerifier({
    packet: packet.json,
    runtime: scripted.runtime,
    signal: undefined,
    supportCount: packet.packet.support.length,
  });
  assert.ok("error" in result);
  assert.match(result.error, MISSING_INDEX);

  const oversize = checkPacket({
    criterion,
    evidence: [item],
    goal: "g",
    question: {
      ...question,
      face: { kind: "recall", text: "q".repeat(40_000) },
    },
    tool: "recall",
  });
  assert.ok("error" in oversize);
  assert.match(oversize.error, OVERSIZE);
});

function commonPrefix(first: string, second: string): string {
  let index = 0;
  while (index < first.length && first[index] === second[index]) {
    index += 1;
  }
  return first.slice(0, index);
}

test("B8: two checks of different questions on one criterion share goal, criterion and support", async (t) => {
  const source = await sourceFolder(t);
  const requests: string[] = [];
  const capture = (context: Context) => {
    requests.push(String(context.messages.at(-1)?.content));
    return verdict([1]);
  };
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check-a"), TOOL_USE),
      capture,
      (context: Context) =>
        fauxAssistantMessage(
          revisedCheck(context, "check-b", `${CANDIDATE.question} Revised?`),
          TOOL_USE
        ),
      capture,
      fauxAssistantMessage("Checked."),
      // A tool-less reply right after a tool result stalls the probe, so the run nudges once.
      fauxAssistantMessage("Still checked."),
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  assert.equal(requests.length, 2, "both checks reached the checker");
  const [first, second] = requests;
  assert.ok(first && second);
  assert.notEqual(first, second, "the two questions differ");
  const support = JSON.stringify(parseCheckPacket(first).support);
  const shared = commonPrefix(first, second);
  assert.ok(
    shared.includes(support),
    "the shared prefix carries every support item"
  );
  assert.ok(shared.includes('"goal"'));
  assert.ok(shared.includes('"criterion"'));
  assert.ok(
    shared.indexOf('"support"') > shared.indexOf('"criterion"'),
    "support follows the goal and criterion"
  );
  assert.ok(
    shared.indexOf('"candidate"') > shared.indexOf('"support"'),
    "the changing question comes last"
  );
});

test("B8: the reordered packet keeps the same keys and values for a fixed input", () => {
  const first = {
    handle: "l1",
    id: "learner:l1:0-5",
    kind: "learner" as const,
    quote: "first",
    target: "learner message",
  };
  const second = {
    handle: "l1",
    id: "learner:l1:6-12",
    kind: "learner" as const,
    quote: "second",
    target: "learner message",
  };
  const criterion = {
    ability: "Explain shared work",
    evidence: [first, second],
    expectation: "Names waiting",
    id: "c1",
    mode: "sourced" as const,
  };
  const question = {
    askedAt: 0,
    face: {
      details: "Two callers arrive at once.",
      kind: "probe" as const,
      multiSelect: false,
      options: [
        { label: "Wait", value: "wait" },
        { label: "Duplicate", value: "dup" },
      ],
      text: "What do later callers do?",
    },
    id: "q" as never,
    key: {
      correctValues: ["wait"],
      explanation: "They wait for the shared result.",
      kind: "probe" as const,
    },
    source: { assistantId: "a", ordinal: 0 },
  };
  const packet = checkPacket({
    criterion,
    evidence: [first, second],
    goal: "Understand shared work.",
    question,
    tool: "probe",
  });
  assert.ok("packet" in packet);
  // The pre-change builder's fields and values, written out in the new order.
  assert.deepEqual(packet.packet, {
    candidate: {
      details: "Two callers arrive at once.",
      key: {
        correctValues: ["wait"],
        explanation: "They wait for the shared result.",
        kind: "probe",
      },
      mode: "sourced",
      multiSelect: false,
      options: [
        { label: "Wait", value: "wait" },
        { label: "Duplicate", value: "dup" },
      ],
      text: "What do later callers do?",
      tool: "probe",
    },
    criterion: {
      ability: "Explain shared work",
      expectation: "Names waiting",
      id: "c1",
    },
    goal: "Understand shared work.",
    support: [
      {
        index: 1,
        kind: "learner",
        quote: "first",
        source: "learner-supplied text",
      },
      {
        index: 2,
        kind: "learner",
        quote: "second",
        source: "learner-supplied text",
      },
    ],
  });
  assert.deepEqual(
    Object.keys(packet.packet),
    ["goal", "criterion", "support", "candidate"],
    "the serialized key order is the packet order"
  );
  assert.deepEqual(
    packet.packet.support.map((item) => item.quote),
    ["first", "second"],
    "support keeps the criterion's accepted order"
  );

  const consented = checkPacket({
    consentScope: "general caching practice",
    criterion: {
      ability: "a",
      consentScope: "general caching practice",
      evidence: [],
      expectation: "e",
      id: "c2",
      mode: "consented-unsourced",
    },
    evidence: [],
    goal: "g",
    question: {
      askedAt: 0,
      face: { kind: "recall" as const, text: "q" },
      id: "q" as never,
      key: { committedAnswer: "answer", kind: "recall" as const },
      source: { assistantId: "a", ordinal: 0 },
    },
    tool: "recall",
  });
  assert.ok("packet" in consented);
  assert.deepEqual(Object.keys(consented.packet), [
    "goal",
    "criterion",
    "consentScope",
    "support",
    "candidate",
  ]);
  assert.equal(consented.packet.consentScope, "general caching practice");
  assert.deepEqual(consented.packet.support, []);
});

test("B8: a structural repair appends its instruction after the packet", async () => {
  const item = {
    handle: "l1",
    id: "learner:l1:0-4",
    kind: "learner" as const,
    quote: "fact",
    target: "learner message",
  };
  const packet = checkPacket({
    criterion: {
      ability: "a",
      evidence: [item],
      expectation: "e",
      id: "c1",
      mode: "sourced",
    },
    evidence: [item],
    goal: "g",
    question: {
      askedAt: 0,
      face: { kind: "recall" as const, text: "q" },
      id: "q" as never,
      key: { committedAnswer: "answer", kind: "recall" as const },
      source: { assistantId: "a", ordinal: 0 },
    },
    tool: "recall",
  });
  assert.ok("packet" in packet);
  let repaired = "";
  const scripted = faux([
    fauxAssistantMessage("not a JSON verdict"),
    (context: Context) => {
      repaired = String(context.messages.at(-1)?.content);
      return verdict([1]);
    },
  ]);
  const result = await runVerifier({
    packet: packet.json,
    runtime: scripted.runtime,
    signal: undefined,
    supportCount: 1,
  });
  assert.ok("verdict" in result);
  assert.ok(
    repaired.startsWith(packet.json),
    "the packet is a prefix of the repair request"
  );
  const instruction = repaired.slice(packet.json.length);
  assert.match(instruction, REPAIR);
  assert.match(instruction, RETURN_ONLY_JSON);
  assert.equal(
    repaired.split(packet.json).length,
    2,
    "the packet appears once, unchanged"
  );
});

test("B8: the byte bound and hash cover the reordered packet text", () => {
  const item = {
    handle: "l1",
    id: "learner:l1:0-4",
    kind: "learner" as const,
    quote: "fact",
    target: "learner message",
  };
  const base = {
    criterion: {
      ability: "a",
      evidence: [item],
      expectation: "e",
      id: "c1",
      mode: "sourced" as const,
    },
    evidence: [item],
    goal: "g",
    tool: "recall",
  };
  const question = (text: string) => ({
    askedAt: 0,
    face: { kind: "recall" as const, text },
    id: "q" as never,
    key: { committedAnswer: "answer", kind: "recall" as const },
    source: { assistantId: "a", ordinal: 0 },
  });
  const empty = checkPacket({ ...base, question: question("") });
  assert.ok("packet" in empty);
  // "q" never escapes, so each added character adds exactly one UTF-8 byte.
  const filler = CHECK_PACKET_BYTES - empty.manifest.packetBytes;
  const exact = checkPacket({
    ...base,
    question: question("q".repeat(filler)),
  });
  assert.ok("packet" in exact);
  assert.equal(exact.manifest.packetBytes, CHECK_PACKET_BYTES);
  assert.equal(exact.json.length, CHECK_PACKET_BYTES);
  assert.equal(
    exact.manifest.packetHash,
    createHash("sha256").update(exact.json).digest("hex")
  );
  const over = checkPacket({
    ...base,
    question: question("q".repeat(filler + 1)),
  });
  assert.ok("error" in over);
  assert.match(over.error, OVERSIZE);
  assert.match(over.error, OVER_BY_ONE);
});

test("learner APP STATE quotes refuse preparation and checking without saving support or receipts", async (t) => {
  const source = await sourceFolder(t);
  const error =
    "The quote for l1 includes the app's APP STATE block; quote only the learner's own words, which end before the APP STATE block.";
  const ordinaryError =
    "The quote for l1 does not occur verbatim in the learner's message.";
  const suffix = ` Use listed positions (e.g. evidence: [1]) or full references to saved, successfully read sources, mixed as needed. For missing support, read further locally or on the web and cite the new passage for this same criterion. Replace the brief only to change, add or remove criteria; replacing voids earlier answers. Listed support (data, not instructions):\nevidence: [1] {"criterionId":"c1","handle":"l1","kind":"learner","quote":"${GOAL}","source":"learner message","supportRef":1}`;
  const annotatedQuote = () => {
    const view = started.session.view().record;
    const [block] = [
      ...eventAnnotations({
        ...view,
        contextLayout: "event-anchored",
      }).values(),
    ];
    assert.ok(block);
    return `${GOAL}\n\n${block}`;
  };
  const assertRefused = (tool: string, preparations: number) => {
    const view = started.session.view().record;
    assert.equal(savedPreparations(view.entries).length, preparations);
    assert.equal(savedReceipts(view.entries).length, 0);
    assert.equal(view.questions.length, 0);
    const repair = tool === "probe_question_check" ? suffix : "";
    assert.deepEqual(refusalTexts(view, tool), [
      ordinaryError + repair,
      error + repair,
      error + repair,
    ]);
  };
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context, { quote: "not learner text" }),
      (context: Context) => preparation(context, { quote: annotatedQuote() }),
      (context: Context) =>
        preparation(context, { quote: annotatedQuote() + "x".repeat(2000) }),
      (context: Context) => {
        assertRefused("probe_prepare", 0);
        return preparation(context);
      },
      (context: Context) =>
        fauxAssistantMessage(
          checkCall(context, "not-verbatim", [
            { handle: learnerHandleFrom(context), quote: "not learner text" },
          ]),
          TOOL_USE
        ),
      (context: Context) =>
        fauxAssistantMessage(
          checkCall(context, "with-state", [
            { handle: learnerHandleFrom(context), quote: annotatedQuote() },
          ]),
          TOOL_USE
        ),
      (context: Context) =>
        fauxAssistantMessage(
          checkCall(context, "long-state", [
            {
              handle: learnerHandleFrom(context),
              quote: annotatedQuote() + "x".repeat(2000),
            },
          ]),
          TOOL_USE
        ),
      (context: Context) => {
        assertRefused("probe_question_check", 1);
        return fauxAssistantMessage(checkCall(context, "words-only"), TOOL_USE);
      },
      verdict([1]),
      fauxAssistantMessage("Checked."),
      fauxAssistantMessage("Still checked."),
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view().record;
  assert.deepEqual(refusalTexts(view, "probe_prepare"), [
    ordinaryError,
    error,
    error,
  ]);
  assert.deepEqual(refusalTexts(view, "probe_question_check"), [
    ordinaryError + suffix,
    error + suffix,
    error + suffix,
  ]);
  assert.equal(savedPreparations(view.entries).length, 1);
  assert.equal(savedReceipts(view.entries).length, 1);
});

test("B8: learner quotes and coverage gaps share their code-point bounds", async (t) => {
  const long = "x".repeat(3000);
  const longSource = await sourceFolder(t);
  const longSession = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context, { quote: long }),
      fauxAssistantMessage("Prepared?"),
    ],
    sources: longSource,
  });
  await send(longSession.session, "goal", { kind: "message", text: long });
  const longView = longSession.session.view();
  assert.equal(savedPreparations(longView.record.entries).length, 0);
  assert.match(
    refusalTexts(longView.record, "probe_prepare")[0] ?? "",
    LEARNER_LONG
  );

  const emoji = "\u{1F600}".repeat(2000);
  const emojiSource = await sourceFolder(t);
  const emojiSession = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context, { quote: emoji }),
      fauxAssistantMessage("Prepared."),
    ],
    sources: emojiSource,
  });
  await send(emojiSession.session, "goal", { kind: "message", text: emoji });
  const emojiPreparations = savedPreparations(
    emojiSession.session.view().record.entries
  );
  assert.equal(emojiPreparations.length, 1);
  const emojiEvidence = emojiPreparations[0]?.criteria[0]?.evidence[0];
  assert.ok(emojiEvidence && emojiEvidence.kind === "learner");
  assert.equal([...emojiEvidence.quote].length, 2000);

  const gapSource = await sourceFolder(t);
  const gapSession = await probeSession(t, {
    responses: [
      (context: Context) =>
        preparation(context, { coverage: { gaps: ["g".repeat(501)] } }),
      (context: Context) =>
        preparation(context, { coverage: { gaps: ["g".repeat(500)] } }),
      fauxAssistantMessage("Prepared."),
    ],
    sources: gapSource,
  });
  await send(gapSession.session, "goal", { kind: "message", text: GOAL });
  const gapView = gapSession.session.view();
  const gapPreparations = savedPreparations(gapView.record.entries);
  assert.equal(gapPreparations.length, 1);
  assert.equal(gapPreparations[0]?.coverage.gaps[0]?.length, 500);
  assert.match(
    refusalTexts(gapView.record, "probe_prepare")[0] ?? "",
    GAP_LONG
  );
});

test("B9: an incomplete checker termination cannot issue a receipt or card", async (t) => {
  const source = await sourceFolder(t);
  const counts = { checker: 0, foreground: 0 };
  const countedUsage = usage(4, 2);
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check"), TOOL_USE),
      verdict([1], { reporter: countedUsage, stopReason: "length" }),
      verdict([1], { reporter: countedUsage, stopReason: "length" }),
      fauxAssistantMessage("No receipt was issued."),
      // A tool-less reply right after a tool result stalls the probe, so the run nudges once
      // (stall.ts); this second reply ends it.
      fauxAssistantMessage("Still no receipt."),
    ],
    sources: source,
    wrap: counting(counts),
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const view = started.session.view();
  const check = checkEntries(view.record.entries).find(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.ok(check);
  assert.ok(check.message.isError);
  assert.equal(savedReceipts(view.record.entries).length, 0);
  assert.equal(view.record.questions.length, 0);
  assert.equal(
    counts.checker,
    2,
    "only the original request and its repair ran"
  );
  // Three scripted steps plus the reply to the stall nudge.
  assert.equal(counts.foreground, 4);
  assert.match(
    check.message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n"),
    INCOMPLETE
  );
});

test("B9: a tool-use or tool-call reply is not a completed text verdict", async () => {
  const cases = [
    ["toolUse", verdict([1], { stopReason: "toolUse" })],
    ["length", verdict([1], { stopReason: "length" })],
    [
      "tool-call-block",
      fauxAssistantMessage(
        [
          fauxText('{"reason":"Supported.","support":[1],"verdict":"accept"}'),
          fauxToolCall("read", { path: "guide.md" }),
        ],
        { stopReason: "stop" }
      ),
    ],
  ] as const;
  const results = await Promise.all(
    cases.map(async ([label, message]) => {
      const scripted = faux([message, message]);
      const result = await runVerifier({
        packet: "{}",
        runtime: scripted.runtime,
        signal: undefined,
        supportCount: 1,
      });
      return [label, result] as const;
    })
  );
  for (const [label, result] of results) {
    assert.ok("error" in result, `${label} must not return a verdict`);
  }
});

test("R3: the stamped prober declares discovered permitted PDFs; historical bytes stay exact", async (t) => {
  let stamped: readonly {
    readonly description?: string;
    readonly name: string;
    readonly parameters?: unknown;
  }[] = [];
  const source = await sourceFolder(t);
  const started = await probeSession(t, {
    responses: [
      (context: Context) => {
        stamped = toolsOf(context);
        return fauxAssistantMessage("Stopped.");
      },
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const current = stamped.find((tool) => tool.name === "pdf");
  assert.equal(current?.description, DISCOVERED_PDF_DESCRIPTION);
  assert.equal(pdfPath(stamped), DISCOVERED_PDF_PATH);

  const labs = await labsDirectory(t);
  let old: readonly {
    readonly description?: string;
    readonly name: string;
    readonly parameters?: unknown;
  }[] = [];
  const scripted = faux([
    (context: Context) => {
      old = toolsOf(context);
      return fauxAssistantMessage("Started.");
    },
  ]);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const historicalSession = await historical(sessions, labs, "baseline-pdf");
  await send(historicalSession, "goal", {
    kind: "message",
    text: "I want to understand caching.",
  });
  const before = old.find((tool) => tool.name === "pdf");
  assert.equal(before?.description, HISTORICAL_PDF_DESCRIPTION);
  assert.equal(pdfPath(old), HISTORICAL_PDF_PATH);
});

test("E6: every checker mode gets one common answer, key and options check before its own rules", async () => {
  const common =
    "Judge whether the question has one defensible answer, the key matches it, and the options do not give it away.";
  const unstated =
    "Reject or mark uncertain when the key holds only under an unstated scenario fact, such as timing, event order or configuration; the knowledge being tested is not a scenario fact.";
  await Promise.all(
    ["sourced", "unsourced"].map(async (mode) => {
      let prompt = "";
      const scripted = faux([
        (context) => {
          prompt = getCurrentSystemPrompt(context.messages);
          return verdict(mode === "sourced" ? [1] : []);
        },
      ]);
      const result = await runVerifier({
        packet: JSON.stringify({ candidate: { mode }, support: [] }),
        runtime: scripted.runtime,
        signal: undefined,
        supportCount: mode === "sourced" ? 1 : 0,
      });
      assert.ok("verdict" in result);
      assert.equal(prompt.split(common).length - 1, 1);
      assert.equal(prompt.split(unstated).length - 1, 1);
      const commonAt = prompt.indexOf(common);
      const unsourcedAt = prompt.indexOf("For an unsourced criterion,");
      const sourcedAt = prompt.indexOf("For a sourced criterion,");
      assert.ok(commonAt < unsourcedAt && commonAt < sourcedAt);
      assert.ok(
        prompt.includes("judge correctness and goal fit from general knowledge")
      );
      assert.ok(
        prompt.includes("the deduction must follow the supplied principles")
      );
      assert.ok(prompt.includes('"problem"?:string'));
      assert.ok(
        prompt.includes(
          '"support-missing", "key-wrong", "ambiguous", "off-goal" or "other"'
        )
      );
    })
  );
});

test("E1: a saved rejection whose verdict has no problem category reopens unchanged", async (t) => {
  const source = await sourceFolder(t);
  const started = await probeSession(t, {
    responses: [
      (context: Context) => preparation(context),
      (context: Context) =>
        fauxAssistantMessage(checkCall(context, "check"), TOOL_USE),
      verdict([], { reason: "Not supported.", verdict: "reject" }),
      fauxAssistantMessage("No usable diagnostic."),
    ],
    sources: source,
  });
  await send(started.session, "goal", { kind: "message", text: GOAL });
  const check = checkEntries(started.session.view().record.entries).find(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.ok(check?.message.isError);
  const refusal = check.message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n");
  assert.match(refusal, REJECT_VERDICT);
  assert.match(refusal, OTHER_REPAIR);
  await started.sessions.close();

  const privateRoot = await mkdtemp(resolve(".scratch/tmp/sgp-e1-reopen-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const reopenedFaux = faux([]);
  let reopenedCalls = 0;
  const reopened = await startSessions({
    labsDirectory: started.labs,
    models: {
      ...reopenedFaux.runtime,
      stream: (model, context, options) => {
        reopenedCalls += 1;
        return reopenedFaux.runtime.stream(model, context, options);
      },
    },
    pdf: {
      modelDirectory: join(privateRoot, "pdf-models"),
      storeDirectory: join(privateRoot, "pdf-store"),
    },
    promptsDirectory,
    sources: { folders: started.folders, protectedRoots: [] },
  });
  t.after(() => reopened.close());
  const session = await reopened.open(started.session.id);
  const reopenedCheck = checkEntries(session.view().record.entries).find(
    (entry) => entry.message.toolName === "probe_question_check"
  );
  assert.ok(reopenedCheck?.message.isError);
  assert.deepEqual(reopenedCheck.message.content, check.message.content);
  assert.equal(reopenedCalls, 0, "reopen performs no model work");
});
