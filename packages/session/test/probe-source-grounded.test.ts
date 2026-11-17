import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { type FauxRuntime, faux } from "@learning-harness/models";
import { phase } from "@learning-harness/phases";
import { decodeFile, NUDGE_TEXT, repair } from "@learning-harness/record";
import { memoryFolders } from "@learning-harness/sources";
import { history } from "../src/history.ts";
import type { Session, Sessions } from "../src/index.ts";
import {
  labsDirectory,
  pending,
  preConclusionGate,
  promptsDirectory,
  savedText,
  send,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const question =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const guide =
  "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n";
const RECEIPT_ID = /supportReceipt:\s+(?<id>\S+?)(?:\.|$)/mu;
const BRIEF_ID = /Preparation (?<id>probe-brief:\S+|b\d+) accepted/mu;
const LEARNER_HANDLE = /^- (?<handle>l\d+) \[learner\]/gmu;
const TARGET_REVISION = /Current target revision: (?<revision>\d+)\./u;
const CATALOG_HEADER = /Saved evidence handles/u;
const CATALOG_LINES =
  /^- s1 \[text\] \{"active":false,"label":"lines 1-\d+ of \d+"/mu;
const START_END = /start\/end/u;

function readReceipt(text: string): string {
  const match = RECEIPT_ID.exec(text);
  assert.ok(match, `receipt missing from ${text}`);
  return match.groups?.id ?? "";
}

function lastText(step: {
  readonly messages: readonly {
    readonly content: unknown;
    readonly role: string;
  }[];
}): string {
  const last = step.messages.at(-1);
  if (!last || typeof last.content === "string") {
    return "";
  }
  return (last.content as readonly { text?: string; type: string }[])
    .flatMap((block) =>
      block.type === "text" && block.text ? [block.text] : []
    )
    .join("\n");
}

function requestText(context: Context): string {
  return context.messages
    .flatMap((message) => {
      if (typeof message.content === "string") {
        return [message.content];
      }
      return (
        message.content as readonly { text?: string; type: string }[]
      ).flatMap((block) =>
        block.type === "text" && block.text ? [block.text] : []
      );
    })
    .join("\n");
}

/** The fake model takes the server-issued brief id from the provider-visible prepare result. */
function briefIdFrom(context: Context): string {
  const text = requestText(context);
  const match = BRIEF_ID.exec(text);
  assert.ok(
    match,
    `no accepted brief id in provider context: ${text.slice(-2000)}`
  );
  return match.groups?.id ?? "";
}

/** The fake model takes saved evidence handles from the provider-visible catalog. */
function handleFrom(context: Context, kind: "pdf" | "text" = "text"): string {
  const [system] = context.messages;
  const prompt = typeof system?.content === "string" ? system.content : "";
  const match = new RegExp(`^- (?<handle>s\\d+) \\[${kind}\\]`, "mu").exec(
    prompt
  );
  assert.ok(
    match,
    `no ${kind} evidence handle in the provider-visible catalog: ${prompt.slice(-2000)}`
  );
  return match.groups?.handle ?? "";
}

function systemPrompt(context: Context): string {
  const [system] = context.messages;
  return typeof system?.content === "string" ? system.content : "";
}

/** The latest learner-origin handle visible in the bounded catalog (l1, l2, ...). */
function learnerHandleFrom(context: Context): string {
  const matches = [...systemPrompt(context).matchAll(LEARNER_HANDLE)];
  assert.ok(
    matches.length > 0,
    "no learner handle in the provider-visible catalog"
  );
  return matches.at(-1)?.groups?.handle ?? "";
}

/** The current target revision, exposed in the same bounded catalog header. */
function targetRevisionFrom(context: Context): number {
  const match = TARGET_REVISION.exec(systemPrompt(context));
  assert.ok(
    match,
    "no current target revision in the provider-visible catalog"
  );
  return Number(match.groups?.revision);
}

async function sourceFolder(t: { after: (fn: () => Promise<void>) => void }) {
  await resolve(".scratch/tmp", ".");
  const directory = await mkdtemp(resolve(".scratch/tmp/sgp-source-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  await writeFile(join(directory, "guide.md"), guide);
  return directory;
}

async function newSession(
  t: Parameters<typeof labsDirectory>[0],
  sources: Awaited<ReturnType<typeof sourceFolder>>,
  responses: readonly unknown[],
  mechanics: "choice" | "recall" = "choice"
): Promise<{
  readonly labs: string;
  readonly scripted: FauxRuntime;
  readonly session: Session;
  readonly sessions: Sessions;
}> {
  const labs = await labsDirectory(t);
  const folders = memoryFolders();
  await folders.write({ folders: [sources] });
  const scripted = faux(responses as never);
  const { Sessions: SessionsClass } = await import("../src/index.ts");
  const sessions = await SessionsClass.start({
    labsDirectory: labs,
    learningDirectory: join(labs, "../learning"),
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders, protectedRoots: [] },
  });
  t.after(() => sessions.close());
  // Preserve this preparation-era fixture's conclusion policy; new-gate tests create normally.
  const session = await preConclusionGate(
    sessions,
    labs,
    "source-grounded",
    mechanics
  );
  return { labs, scripted, session, sessions };
}

test("new-policy text: repaired check and pose still share a receipt, then conclude", async (t) => {
  const encodedQuestion = "A hot key expires.\\n\\nWhich readers share work?";
  const repairedQuestion = "A hot key expires.\n\nWhich readers share work?";
  let unlocked: Context | undefined;
  let nudged: Context | undefined;
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const end = guide.trimEnd().length;
  const responses = [
    fauxAssistantMessage(
      fauxToolCall("read", { path: sourcePath }, { id: "r1" }),
      toolUse
    ),
    (context: Context) =>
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
                    { handle: handleFrom(context), lineEnd: 1, lineStart: 1 },
                  ],
                  expectation:
                    "Names concurrent misses and the single shared read that the others wait on.",
                  id: "c1",
                  mode: "sourced",
                },
              ],
              goal: "Understand single-flight caching.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "p1" }
        ),
        toolUse
      ),
    (context: Context) => {
      unlocked = context;
      return fauxAssistantMessage("");
    },
    (context: Context) => {
      nudged = context;
      return fauxAssistantMessage(
        fauxToolCall(
          "probe_question_check",
          {
            briefId: briefIdFrom(context),
            correctAnswer: "many",
            criterionId: "c1",
            evidence: [{ end, handle: handleFrom(context), start: 0 }],
            explanation:
              "All concurrent misses reach the database without coordination.",
            options: [
              { label: "One", value: "one" },
              { label: "Many", value: "many" },
            ],
            question: encodedQuestion,
            targetRevision: targetRevisionFrom(context),
            tool: "probe",
          },
          { id: "c1" }
        ),
        toolUse
      );
    },
    fauxAssistantMessage(
      '{"support":[1],"reason":"The quoted sentence entails that concurrent misses collapse into one read.","verdict":"accept"}'
    ),
    (context: Context) => {
      const receipt = readReceipt(lastText(context));
      return fauxAssistantMessage(
        fauxToolCall(
          "probe",
          {
            correctAnswer: "many",
            explanation:
              "All concurrent misses reach the database without coordination.",
            options: [
              { label: "One", value: "one" },
              { label: "Many", value: "many" },
            ],
            question: repairedQuestion,
            supportReceipt: receipt,
          },
          { id: "q1" }
        ),
        toolUse
      );
    },
    fauxAssistantMessage(
      fauxToolCall(
        "probe_done",
        {
          assessment: {
            forLearner:
              "- You can explain the shared read.\n- Next, trace the waiters.",
            strands: [
              {
                assessment:
                  "Floor: one shared read. Ceiling: waiter fan-out. Build from the guard.",
                strand: "single flight",
              },
            ],
            summary: "Build from the shared read.",
          },
        },
        { id: "d1" }
      ),
      toolUse
    ),
    fauxAssistantMessage("Assessment recorded."),
    fauxAssistantMessage("Let's plan from that starting point."),
  ];
  const { session } = await newSession(t, source, responses);
  assert.equal(session.view().record.probePolicy, "source-grounded");
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const prepared = view.entries.find(
    (entry) =>
      entry.kind === "tool" && entry.message.toolName === "probe_prepare"
  );
  assert.ok(prepared?.kind === "tool" && !prepared.message.isError);
  const details = prepared.message.details as {
    preparation?: { criteria?: readonly { id?: string }[] };
  };
  assert.equal(details.preparation?.criteria?.[0]?.id, "c1");
  assert.ok(unlocked, "the next request follows the accepted commit");
  assert.ok(
    lastText(unlocked).includes(
      "Graded tools are now available: check your first question with probe_question_check, then ask it with probe (or recall)."
    ),
    "the accepted commit announces the unlock and first diagnostic"
  );
  const tools = new Set<string>();
  for (const message of unlocked.messages) {
    if (message.role === "system") {
      for (const removed of message.toolsRemoved ?? []) {
        tools.delete(removed.name);
      }
      for (const added of message.toolsAdded ?? []) {
        tools.add(added.name);
      }
    }
  }
  for (const name of ["probe", "probe_question_check", "probe_done"]) {
    assert.ok(tools.has(name), `accepted brief unlocks ${name}`);
  }
  assert.ok(nudged);
  const nudge = nudged.messages.at(-1);
  assert.equal(nudge?.role, "user");
  assert.equal(
    nudge && typeof nudge.content === "string" ? nudge.content : "",
    NUDGE_TEXT["probe-stalled"],
    "after acceptance, the nudge points to questions or conclusion"
  );
  const [open] = pending(view);
  assert.ok(open);
  assert.equal(view.questions.length, 1);
  assert.equal(view.questions[0]?.entry.face.text, repairedQuestion);
  assert.equal(
    history(view).some((item) => item.kind === "question"),
    true
  );
  const wire = JSON.stringify(history(view));
  assert.ok(!wire.includes("all concurrent misses reach the database"));
  await send(session, "answer", {
    answer: { confidence: 70, kind: "submit", values: ["many"] },
    kind: "answer",
    question: open,
  });
  const concluded = session.view().record;
  assert.equal(phase(concluded).kind, "plan");
  assert.equal(concluded.phaseEvents.length, 1);
});

test("new-policy recall: read, accepted brief, no-tools check, exact recall card, answer, conclusion", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  const end = guide.indexOf(";");
  const recallQuestion =
    "How does single-flight avoid duplicate database reads after expiry?";
  const recallAnswer =
    "One caller performs the read; concurrent callers wait for it and reuse the result.";
  const responses = [
    fauxAssistantMessage(
      fauxToolCall("read", { path: sourcePath }, { id: "r1" }),
      toolUse
    ),
    (context: Context) =>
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
                  evidence: [{ end, handle: handleFrom(context), start: 0 }],
                  expectation:
                    "Names the single shared read and the waiters that reuse it.",
                  id: "c1",
                  mode: "sourced",
                },
              ],
              goal: "Understand single-flight caching.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "p1" }
        ),
        toolUse
      ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_question_check",
          {
            briefId: briefIdFrom(context),
            correctAnswer: recallAnswer,
            criterionId: "c1",
            evidence: [{ end, handle: handleFrom(context), start: 0 }],
            question: recallQuestion,
            targetRevision: targetRevisionFrom(context),
            tool: "recall",
          },
          { id: "c1" }
        ),
        toolUse
      ),
    fauxAssistantMessage(
      '{"support":[1],"reason":"The delivered sentence names one shared read that later readers wait for.","verdict":"accept"}'
    ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "recall",
          {
            correctAnswer: recallAnswer,
            question: recallQuestion,
            supportReceipt: readReceipt(lastText(context)),
          },
          { id: "q1" }
        ),
        toolUse
      ),
    fauxAssistantMessage(
      fauxToolCall(
        "probe_done",
        {
          assessment: {
            forLearner:
              "- You can explain the shared read.\n- Next, trace the waiters.",
            strands: [
              {
                assessment:
                  "Floor: one shared read. Ceiling: waiter fan-out. Build from the guard.",
                strand: "single flight",
              },
            ],
            summary: "Build from the shared read.",
          },
        },
        { id: "d1" }
      ),
      toolUse
    ),
    fauxAssistantMessage("Assessment recorded."),
    fauxAssistantMessage("Let's plan from that starting point."),
  ];
  const { session, scripted } = await newSession(
    t,
    source,
    responses,
    "recall"
  );
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  assert.equal(view.questions.length, 1);
  assert.equal(view.questions[0]?.kind, "pending");
  const [open] = pending(view);
  assert.ok(open);
  const wire = JSON.stringify(history(view));
  assert.ok(!wire.includes(recallAnswer));
  await send(session, "answer", {
    answer: { kind: "submit", text: recallAnswer },
    kind: "answer",
    question: open,
  });
  const concluded = session.view().record;
  assert.equal(phase(concluded).kind, "plan");
  const [answered] = concluded.questions;
  assert.equal(answered?.kind, "answered");
  if (answered?.kind === "answered") {
    assert.equal(answered.answer.kind, "recall");
    assert.equal(
      answered.answer.kind === "recall" ? answered.answer.text : "",
      recallAnswer
    );
  }
  assert.equal(scripted.remainingResponses(), 0);
});

test("new-policy request: saved handles are model-visible and no catalog tool is declared", async (t) => {
  const source = await sourceFolder(t);
  const sourcePath = join(source, "guide.md");
  let seen:
    | { readonly prompt: string; readonly tools: readonly string[] }
    | undefined;
  const responses = [
    fauxAssistantMessage(
      fauxToolCall("read", { path: sourcePath }, { id: "r1" }),
      toolUse
    ),
    (context: Context) => {
      const [system] = context.messages;
      seen = {
        prompt: typeof system?.content === "string" ? system.content : "",
        tools:
          system?.role === "system"
            ? (system.toolsAdded ?? []).map((tool) => tool.name)
            : [],
      };
      return fauxAssistantMessage("Read it.");
    },
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", { kind: "message", text: "Understand caches." });
  assert.ok(seen);
  assert.match(seen.prompt, CATALOG_HEADER);
  assert.match(seen.prompt, CATALOG_LINES);
  assert.ok(seen.tools.includes("probe_prepare"));
  assert.ok(!seen.tools.includes("probe_evidence"));
  assert.ok(
    !seen.tools.includes("probe"),
    "graded probing waits for an accepted brief"
  );
});

test("new-policy refusal: an unprepared graded call saves no card and never concludes", async (t) => {
  const source = await sourceFolder(t);
  const responses = [
    fauxAssistantMessage(
      [
        fauxToolCall(
          "probe",
          {
            correctAnswer: "many",
            explanation: "No coordination.",
            options: [
              { label: "One", value: "one" },
              { label: "Many", value: "many" },
            ],
            question,
            supportReceipt: "probe-receipt:forged:0",
          },
          { id: "q1" }
        ),
        fauxToolCall(
          "probe_done",
          {
            assessment: {
              forLearner: "Nope.",
              strands: [{ assessment: "Nope.", strand: "nope" }],
            },
          },
          { id: "d1" }
        ),
      ],
      toolUse
    ),
    fauxAssistantMessage("Stopped."),
    // A tool-less reply right after a tool result stalls the probe, so the run nudges once
    // (stall.ts); this second reply ends it.
    fauxAssistantMessage("Still stopped."),
    fauxAssistantMessage(
      fauxToolCall(
        "ask_user_question",
        {
          options: [{ label: "Explain it" }, { label: "Show an example" }],
          question: "How should I start?",
        },
        { id: "a1" }
      ),
      toolUse
    ),
  ];
  const { labs, scripted, session, sessions } = await newSession(
    t,
    source,
    responses
  );
  await send(session, "goal", { kind: "message", text: "Understand caches." });
  const view = session.view().record;
  assert.equal(
    view.questions.filter((state) => state.kind === "pending").length,
    0
  );
  assert.equal(view.phaseEvents.length, 0);
  assert.ok(
    !view.entries.some(
      (entry) => entry.kind === "assistant" && entry.questions.length > 0
    )
  );
  const refused = view.entries.filter(
    (entry) =>
      entry.kind === "tool" &&
      (entry.message.toolName === "probe" ||
        entry.message.toolName === "probe_done")
  );
  assert.equal(refused.length, 2);
  assert.ok(
    refused.every((entry) => entry.kind === "tool" && entry.message.isError)
  );
  assert.notEqual(session.view().recovery.kind, "reply-failed");
  // Reopening, listing and two repairs must not reinterpret the refused batch as a card.
  const remaining = scripted.remainingResponses();
  await sessions.listLearning();
  await sessions.open(session.id);
  assert.equal(scripted.remainingResponses(), remaining);
  const file = decodeFile(JSON.parse(await savedText(labs, session.id)));
  const firstRepair = repair(file, Date.now());
  const secondRepair = repair(firstRepair.next, Date.now());
  assert.deepEqual(firstRepair.report.reposed, []);
  assert.equal(
    secondRepair.next.entries.filter(
      (entry) => entry.kind === "assistant" && entry.questions.length > 0
    ).length,
    0
  );
  await send(session, "clarify", {
    kind: "message",
    text: "Explain it.",
  });
  const after = session.view().record;
  assert.equal(pending(after).length, 1);
});

test("new-policy refusal: a forged span or a changed candidate never yields a card", async (t) => {
  const source = await sourceFolder(t);
  const end = guide.indexOf(";");
  const responses = [
    fauxAssistantMessage(
      fauxToolCall("read", { path: join(source, "guide.md") }, { id: "r1" }),
      toolUse
    ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_prepare",
          {
            action: "commit",
            brief: {
              anchors: [learnerHandleFrom(context)],
              coverage: {},
              criteria: [
                {
                  ability: "Explain the guard",
                  evidence: [{ end, handle: handleFrom(context), start: 0 }],
                  expectation: "Names the shared read.",
                  id: "c1",
                  mode: "sourced",
                },
              ],
              goal: "Understand single-flight caching.",
            },
            predecessor: null,
            targetRevision: targetRevisionFrom(context),
          },
          { id: "p1" }
        ),
        toolUse
      ),
    (context: Context) =>
      fauxAssistantMessage(
        fauxToolCall(
          "probe_question_check",
          {
            briefId: briefIdFrom(context),
            correctAnswer: "many",
            criterionId: "c1",
            evidence: [
              { end: end + 2000, handle: handleFrom(context), start: 0 },
            ],
            explanation: "No coordination.",
            options: [
              { label: "One", value: "one" },
              { label: "Many", value: "many" },
            ],
            question,
            targetRevision: targetRevisionFrom(context),
            tool: "probe",
          },
          { id: "c1" }
        ),
        toolUse
      ),
    fauxAssistantMessage(
      fauxToolCall(
        "probe",
        {
          correctAnswer: "many",
          explanation: "No coordination.",
          options: [
            { label: "One", value: "one" },
            { label: "Many", value: "many" },
          ],
          question,
          supportReceipt: "probe-receipt:forged:0",
        },
        { id: "q1" }
      ),
      toolUse
    ),
    fauxAssistantMessage("Stopped."),
  ];
  const { session } = await newSession(t, source, responses);
  await send(session, "goal", { kind: "message", text: "Understand caches." });
  const view = session.view().record;
  assert.equal(view.questions.length, 0);
  const check = view.entries.find(
    (entry) =>
      entry.kind === "tool" && entry.message.toolName === "probe_question_check"
  );
  assert.ok(check?.kind === "tool" && check.message.isError);
  assert.match(lastText({ messages: [check.message] }), START_END);
  const probes = view.entries.filter(
    (entry) => entry.kind === "tool" && entry.message.toolName === "probe"
  );
  assert.equal(probes.length, 1);
  assert.ok(
    probes.every((entry) => entry.kind === "tool" && entry.message.isError)
  );
});
