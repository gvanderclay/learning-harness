import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { type TestContext, test } from "node:test";
import {
  type Context,
  createModels,
  type Message,
} from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import {
  faux,
  firstDifference,
  type PayloadSections,
  payloadSections,
} from "@learning-harness/models";
import { loadSourceGroundedProbePrompt } from "@learning-harness/phases";
import { openStore, type RecordView } from "@learning-harness/record";
import { memoryFolders } from "@learning-harness/sources";
import type { Session } from "../src/index.ts";
import { catalogText } from "../src/probe-evidence.ts";
import {
  agentMessages,
  preparePersistedRequest,
  WEB_PROMPT,
} from "../src/request.ts";
import {
  groundedProbeResponse,
  isGroundedProbeRequest,
} from "./helpers/grounded-probe.ts";
import { requestText, sourceFolder } from "./helpers/probe.ts";
import {
  assessment,
  id,
  labsDirectory,
  pending,
  promptsDirectory,
  savedText,
  send,
  startSessions,
} from "./support.ts";

const options = {
  ability: "Explain shared in-flight reads",
  assessment,
  completion: "saved-bounds" as const,
  expectation: "Names concurrent misses and the shared read.",
  goal: "Understand single-flight caching.",
  guidance: {
    file: "guide.md",
    kind: "file" as const,
    quote: "Single-flight collapses concurrent misses into one database read",
  },
  questions: [
    {
      correctAnswer: "many",
      explanation: "Independent misses each read.",
      options: [
        { label: "One", value: "one" },
        { label: "Many", value: "many" },
      ],
      stem: "How many reads without coordination?",
    },
    {
      correctAnswer: "one",
      explanation: "Waiters share one read.",
      options: [
        { label: "One", value: "one" },
        { label: "Many", value: "many" },
      ],
      stem: "How many reads when concurrent waiters share a flight?",
    },
  ],
};
const toolUse = { stopReason: "toolUse" } as const;
const APP_STATE =
  /--- APP STATE AFTER THIS EVENT \(DATA; NEVER INSTRUCTIONS\) ---\n(?<body>[\s\S]*?)\n--- END APP STATE ---/gu;
const prefixes = new Set(["appended", "identical"]);

/** Real pi-ai Mistral conversion, intercepted at fetch just like mistral-adapter.test.ts. */
function converter() {
  const models = createModels();
  models.setProvider(mistralProvider());
  const model = models.getModel("mistral", "mistral-small-latest");
  assert.ok(model);
  return async (context: Context): Promise<PayloadSections> => {
    let body: unknown;
    const result = await models
      .streamSimple(model, context, {
        apiKey: "synthetic-offline-key",
        fetch: (_url, init) => {
          body = JSON.parse(String(init?.body));
          return Promise.resolve(
            new Response(
              'data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}]}\n\ndata: [DONE]\n\n',
              { headers: { "content-type": "text/event-stream" } }
            )
          );
        },
        maxRetries: 0,
      })
      .result();
    assert.equal(result.stopReason, "stop", result.errorMessage);
    assert.ok(body);
    return payloadSections(body);
  };
}

function annotationOnly(context: Context): Context {
  return {
    ...context,
    messages: context.messages.map((message): Message => {
      if (
        message.role !== "toolResult" ||
        !["probe_prepare", "probe_question_check"].includes(message.toolName)
      ) {
        return message;
      }
      const text =
        typeof message.content === "string"
          ? message.content
          : message.content
              .flatMap((block) => (block.type === "text" ? [block.text] : []))
              .join("\n");
      const annotations = [...text.matchAll(APP_STATE)]
        .map((match) => match[0])
        .join("\n");
      return { ...message, content: [{ text: annotations, type: "text" }] };
    }),
  };
}

interface Captured {
  readonly context: Context;
  readonly payload: PayloadSections;
  readonly view: RecordView;
}
async function journey(
  t: TestContext,
  stamped: boolean,
  mechanics: "choice" | "recall" = "choice",
  compact = false
) {
  const labs = await labsDirectory(t);
  const source = await sourceFolder(t);
  const folders = memoryFolders();
  await folders.write({ folders: [source] });
  const requests: Captured[] = [];
  const otherRequests: { context: Context; payload: PayloadSections }[] = [];
  const convert = converter();
  const { completion: _completion, ...baseOptions } = options;
  const probe = groundedProbeResponse({
    ...baseOptions,
    ...(mechanics === "recall" ? {} : { completion: "saved-bounds" as const }),
  });
  let session: Session;
  const reply = async (context: Context) => {
    const tools =
      context.tools ??
      context.messages.flatMap((message) =>
        message.role === "system" ? (message.toolsAdded ?? []) : []
      );
    if (tools.length === 0 && !isGroundedProbeRequest(context)) {
      return fauxAssistantMessage("Earlier history summarized.");
    }
    if (!isGroundedProbeRequest(context)) {
      otherRequests.push({
        context: structuredClone(context),
        payload: await convert(context),
      });
      if (tools.some((tool) => tool.name === "problem")) {
        return fauxAssistantMessage("Practice is ready.");
      }
      const teacher = tools.some((tool) => tool.name === "plan_init");
      if (
        teacher &&
        !context.messages.some(
          (message) =>
            message.role === "toolResult" && message.toolName === "plan_init"
        )
      ) {
        return fauxAssistantMessage(
          fauxToolCall("plan_init", {
            mermaid:
              'graph TD\n  misses["Cache misses"] --> flight["Shared flight"]',
          }),
          toolUse
        );
      }
      return fauxAssistantMessage(
        fauxToolCall("ask_user_question", { question: "Start teaching?" }),
        toolUse
      );
    }
    if (tools.some((tool) => tool.name === "probe_prepare")) {
      requests.push({
        context: structuredClone(context),
        payload: await convert(context),
        view: session.view().record,
      });
    }
    // A stamped model learns all references from annotations, never result prose or system.
    // The fixture still needs source content and discovery output before preparation.
    const prepared = tools.some((tool) => tool.name === "probe_done");
    return probe(stamped && prepared ? annotationOnly(context) : context);
  };
  const scripted = faux(Array.from({ length: 80 }, () => reply));
  const start = () =>
    startSessions({
      ...(stamped ? { contextLayout: "event-anchored" as const } : {}),
      labsDirectory: labs,
      models: scripted.runtime,
      promptsDirectory,
      sources: { folders, protectedRoots: [] },
    });
  if (compact) {
    const store = await openStore(labs);
    const record = await store.createLearning({
      contextLayout: "event-anchored",
      createId: "journey",
      mechanics,
    });
    for (const n of [0, 1]) {
      // biome-ignore lint/performance/noAwaitInLoops: seed turns share a durable record.
      const accepted = await record.commit({
        command: id(`seed-${n}`),
        input: { kind: "message", text: "Earlier context" },
        kind: "input",
        now: 1,
      });
      assert.ok(accepted.kind === "accepted" && accepted.startTurn);
      const message = fauxAssistantMessage("x".repeat(90_000));
      await record.commit({
        kind: "message-end",
        message: {
          ...message,
          usage: { ...message.usage, input: 120_000, totalTokens: 120_000 },
        },
        messageId: `seed-${n}`,
        turn: accepted.startTurn,
      });
      await record.commit({
        kind: "settle",
        now: 2,
        outcome: "complete",
        turn: accepted.startTurn,
      });
    }
    await store.close();
  }
  let sessions = await start();
  t.after(() => sessions.close());
  session = await sessions.createLearning({ createId: "journey", mechanics });
  await send(session, "goal", { kind: "message", text: options.goal });
  const answerNext = async (n: number) => {
    const [question] = pending(session.view().record);
    assert.ok(
      question,
      `diagnostic ${n} pending; recovery ${JSON.stringify(session.view().recovery)}`
    );
    await send(session, `answer-${n}`, {
      answer: {
        confidence: 80,
        kind: "submit",
        values: ["many"],
        ...(mechanics === "recall" ? { text: "An independent read." } : {}),
      },
      kind: "answer",
      question,
    });
  };
  return {
    answerNext,
    current: () => session,
    otherRequests,
    requests,
    restart: async () => {
      const sid = session.id;
      const before = await savedText(labs, sid);
      await sessions.close();
      sessions = await start();
      session = await sessions.open(sid);
      assert.equal(
        await savedText(labs, sid),
        before,
        "open does not rewrite history"
      );
    },
    startPractice: async () => {
      const practice = await sessions.createLearning({
        createId: "practice",
        mechanics: "choice",
        practiceFrom: session.id,
      });
      await send(practice, "start", {
        kind: "message",
        text: "Practice the shared flight.",
      });
    },
  };
}
function differences(requests: readonly Captured[]) {
  return requests
    .slice(1)
    .map((request, index) =>
      firstDifference(
        requests[index]?.payload ?? request.payload,
        request.payload
      )
    );
}
function assertStable(requests: readonly Captured[]) {
  const diffs = differences(requests);
  const tools = diffs.flatMap((difference, index) =>
    difference.kind === "tools" ? [index] : []
  );
  assert.equal(tools.length, 1, JSON.stringify(diffs));
  const step = requests[(tools[0] ?? -1) + 1];
  assert.ok(
    step?.context.tools?.some((tool) => tool.name === "probe_done") ??
      step?.context.messages.some(
        (message) =>
          message.role === "system" &&
          message.toolsAdded?.some((tool) => tool.name === "probe_done")
      ),
    "the single roster change is brief acceptance"
  );
  assert.ok(
    diffs.every(
      (difference) =>
        difference.kind === "tools" || prefixes.has(difference.kind)
    ),
    JSON.stringify(diffs)
  );
}

test("legacy catalog churn is observable in real Mistral payloads", async (t) => {
  const run = await journey(t, false);
  await run.answerNext(1);
  assert.ok(
    differences(run.requests).some((difference) => difference.kind === "system")
  );
});

test("stamped read/commit/check/pose/answer payloads append, except the first accepted-brief roster change", async (t) => {
  const run = await journey(t, true);
  await run.answerNext(1);
  assertStable(run.requests);
  const [first] = run.requests;
  assert.ok(first);
  assert.ok(!first.payload.system.includes("SAVED EVIDENCE CATALOG"));
  assert.ok(!first.payload.system.includes("Target revision"));
  assert.ok(!first.payload.system.includes(WEB_PROMPT));
  assert.ok(requestText(first.context).includes("Target revision: 1"));
  assert.ok(
    run.requests.some((request) =>
      request.context.messages.some(
        (message) =>
          message.role === "toolResult" &&
          message.toolName === "read" &&
          JSON.stringify(message.content).includes("+ - s1 [text]")
      )
    )
  );
  // Projection never annotates saved record content.
  assert.ok(
    !JSON.stringify(run.current().view().record.entries).includes(
      "APP STATE AFTER THIS EVENT"
    )
  );
});

test("stamped source-grounded journey concludes using references from annotations alone, then teacher retains web appendix", async (t) => {
  const run = await journey(t, true);
  await run.answerNext(1);
  await run.answerNext(2);
  const view = run.current().view().record;
  assert.equal(view.phaseEvents.length, 1);
  assert.equal(view.phaseEvents[0]?.completion?.kind, "complete");
  assert.equal(view.teacherHandoff.kind, "consumed");
});

test("stamped reopen preserves the previous provider prefix", async (t) => {
  const run = await journey(t, true);
  const before = run.requests.at(-1);
  assert.ok(before);
  await run.restart();
  await run.answerNext(1);
  const next = run.requests.find(
    (_, index) => index > run.requests.indexOf(before)
  );
  assert.ok(next);
  assert.equal(firstDifference(before.payload, next.payload).kind, "appended");
});

test("after a frozen compaction checkpoint stamped requests keep appending", async (t) => {
  const run = await journey(t, true, "choice", true);
  await run.answerNext(1);
  assert.equal(run.current().view().record.compactions?.length, 1);
  assertStable(run.requests);
});

test("recall keeps the measured-brackets completion contract and offers no fixed finish tool", async (t) => {
  const run = await journey(t, true, "recall");
  await run.answerNext(1);
  await run.answerNext(2);
  assert.equal(run.current().view().record.phaseEvents.length, 1);
  for (const request of run.requests) {
    const system = request.context.messages.find(
      (message) => message.role === "system"
    );
    const tools =
      request.context.tools ??
      (system?.role === "system" ? (system.toolsAdded ?? []) : []);
    assert.ok(!tools.some((tool) => tool.name === "probe_finish_choice"));
    const done = tools.find((tool) => tool.name === "probe_done");
    if (done) {
      assert.ok(!JSON.stringify(done.parameters).includes('"completion"'));
    }
  }
});

test("unstamped request bytes match the pre-B3 assembly from legacy prompts and saved history", async (t) => {
  const run = await journey(t, false);
  await run.answerNext(1);
  const prompt = await loadSourceGroundedProbePrompt(promptsDirectory, true);
  const convert = converter();
  for (const request of run.requests) {
    const tools = toolsFrom(request.context);
    const key = tools.some((tool) => tool.name === "probe_done")
      ? "prepared"
      : "unprepared";
    assert.equal(
      toolHash(tools),
      legacyToolHashes[key],
      `main tool bytes: ${key}`
    );
    const system = request.context.messages.find(
      (message) => message.role === "system"
    );
    assert.ok(system?.role === "system");
    const expected = {
      finishTurn: () => undefined,
      kind: "probe" as const,
      systemPrompt: `${prompt}\n\n---\n\n${WEB_PROMPT}\n\n---\n\n${catalogText(request.view)}`,
      tools: (request.context.tools ?? system.toolsAdded ?? []).map((tool) => ({
        ...tool,
        execute: () => Promise.reject(new Error("not executed")),
        label: tool.name,
      })),
    };
    // biome-ignore lint/performance/noAwaitInLoops: assert each captured request against its own saved prefix.
    const snapshot = await convert({
      messages: agentMessages(expected, request.view),
    });
    assert.deepEqual(request.payload, snapshot);
    const assembled = preparePersistedRequest({
      committed: request.view,
      current: { context: { messages: [] } } as never,
      plan: () => ({ ...expected, systemPrompt: prompt }),
      savedIds: new WeakMap(),
    });
    assert.deepEqual(await convert(assembled.context), snapshot);
  }
});

function toolsFrom(context: Context) {
  const system = context.messages.find((message) => message.role === "system");
  return (
    context.tools ??
    (system?.role === "system" ? (system.toolsAdded ?? []) : [])
  );
}
function descriptionsOf(parameters: object): Record<string, string> {
  const descriptions: Record<string, string> = {};
  const visit = (value: unknown, path: string) => {
    if (!value || typeof value !== "object") {
      return;
    }
    const row = value as Record<string, unknown>;
    if (typeof row.description === "string") {
      descriptions[path] = row.description;
    }
    for (const [name, child] of Object.entries(
      (row.properties ?? {}) as Record<string, unknown>
    )) {
      visit(child, path ? `${path}.${name}` : name);
    }
    visit(row.items, `${path}[]`);
    for (const variant of (row.anyOf ?? []) as unknown[]) {
      visit(variant, path);
    }
  };
  visit(parameters, "");
  return descriptions;
}
function withoutDescriptions(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(withoutDescriptions);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, item]) => key !== "description" || typeof item !== "string"
      )
      .map(([key, item]) => [key, withoutDescriptions(item)])
  );
}
// Fingerprints of the owner-approved tool-text.md, expanded independently at its named fields.
// Dashes mean absence; each shared block is bound at every named use.
const approvedChoiceText: Readonly<Record<string, string>> = {
  ask_user_question:
    "c483ccbec24d62749b1d1df95fd5984da8c958b283b14c0f20a1238e59c685c3",
  find: "c04d0982459712906bfb371282797963742888bde4e215db7d6f0a7acac19d86",
  grep: "1b98001ed7c093398d84bd06af002706d990b8533c4f818a84181f2169b480ea",
  ls: "f15979078ff5ad4209e2c6792636e04694a1a34e9cb0b4b64a222b67a4deffbd",
  pdf: "35afa40ab7d44fcdc4630be47949bf6b5e5027d94f284b4fa2e7dc3aea5d5c26",
  probe: "4a911ac4e6d17fd08f41d17c5beed4158421bb57a93234b28e76874665d7170b",
  probe_done:
    "b2a40c725e6687224931a75e7a8ee46d5f0fa36c3d2c2dedb7b15c644d430582",
  probe_finish_choice:
    "efb723f89bff725c3c0d78dfbdb0de4373070e684ee38657f7042554d313ab71",
  probe_prepare:
    "fd9a4b9b5e86f50bfab7d7deef045a776613515be0c95b097ba9d919db9b0e71",
  probe_question_check:
    "ac730038f11f990d50dc4e999306063c4f760841de047a2b3b49e2738f4cf4ab",
  probe_source_gap:
    "695a8b443f676fc0e86ff72b25c4d533c3317f80a35fde5ae2a778045a999ac4",
  read: "1ceff67d176bcf658b9b72092e95da3749baada82c6b043ba7cf132710d07421",
  session_state:
    "446d01d2d2176d11eba7c537dd0343ebfba4ec403417893f175055759dd72bca",
  web_fetch: "84392f2cc0b6f0fcda220bd285b399190d0d324ec3887af07c454fb52cec84cf",
  web_search:
    "9730e940a90c4b2437284705698ab0db90d7a4a8205f45b8d27585e36080e77c",
};

test("prepared stamped prober tools bind all approved text without schema changes and fit the expanded size guard", async (t) => {
  const legacy = await journey(t, false);
  const stamped = await journey(t, true);
  const prepared = (requests: Captured[]) => {
    const request = requests.find((entry) =>
      toolsFrom(entry.context).some((tool) => tool.name === "probe_done")
    );
    assert.ok(request);
    return toolsFrom(request.context);
  };
  const oldTools = prepared(legacy.requests);
  const newTools = prepared(stamped.requests);
  assert.deepEqual(
    newTools
      .filter((tool) => tool.name !== "session_state")
      .map((tool) => tool.name),
    oldTools.map((tool) => tool.name)
  );
  assert.equal(
    newTools.filter((tool) => tool.name === "session_state").length,
    1
  );
  for (const request of stamped.requests.filter((entry) =>
    toolsFrom(entry.context).some((tool) => tool.name === "probe_done")
  )) {
    assert.deepEqual(
      toolsFrom(request.context),
      newTools,
      "prepared roster and declarations stay stable"
    );
  }
  let size = 0;
  for (const tool of newTools) {
    const descriptions = {
      ...descriptionsOf(tool.parameters),
      description: tool.description,
    };
    const rows = Object.entries(descriptions).sort(([left], [right]) =>
      left.localeCompare(right)
    );
    const hash = createHash("sha256")
      .update(JSON.stringify(rows))
      .digest("hex");
    assert.equal(
      hash,
      approvedChoiceText[tool.name],
      `approved text for ${tool.name}: ${JSON.stringify(descriptions)}`
    );
    size += rows.reduce((sum, [, text]) => sum + text.length, 0);
    const old = oldTools.find((item) => item.name === tool.name);
    if (old) {
      assert.deepEqual(
        withoutDescriptions(tool.parameters),
        withoutDescriptions(old.parameters),
        `schema unchanged: ${tool.name}`
      );
    }
  }
  assert.ok(size < 9000, `expanded descriptions: ${size}`);
  t.diagnostic(`expanded prepared choice descriptions: ${size} characters`);
});

test("stamped teacher changes only session_state; unstamped teacher and practice keep their tool bytes and web appendix", async (t) => {
  const legacy = await journey(t, false);
  const stamped = await journey(t, true);
  await legacy.answerNext(1);
  await legacy.answerNext(2);
  await stamped.answerNext(1);
  await stamped.answerNext(2);
  const [oldTeacher] = legacy.otherRequests;
  const [newTeacher] = stamped.otherRequests;
  assert.ok(oldTeacher && newTeacher);
  assert.ok(newTeacher.payload.system.includes(WEB_PROMPT));
  assert.equal(oldTeacher.payload.system, newTeacher.payload.system);
  const oldTools = toolsFrom(oldTeacher.context);
  assert.equal(
    toolHash(oldTools),
    legacyToolHashes.teacher,
    "main teacher declaration bytes"
  );
  const newTools = toolsFrom(newTeacher.context);
  assert.deepEqual(newTools.slice(0, -1), oldTools);
  assert.equal(newTools.at(-1)?.name, "session_state");
  await legacy.startPractice();
  await stamped.startPractice();
  const oldPractice = legacy.otherRequests.at(-1);
  const newPractice = stamped.otherRequests.at(-1);
  assert.ok(oldPractice && newPractice);
  assert.ok(
    toolsFrom(oldPractice.context).some((tool) => tool.name === "problem")
  );
  assert.ok(newPractice.payload.system.includes(WEB_PROMPT));
  assert.equal(
    toolHash(toolsFrom(oldPractice.context)),
    legacyToolHashes.practice,
    "main practice declaration bytes"
  );
  assert.equal(oldPractice.payload.system, newPractice.payload.system);
  assert.deepEqual(
    toolsFrom(oldPractice.context),
    toolsFrom(newPractice.context)
  );
});

// Captured from 4b8b6b4's phase/source factories plus its unchanged session factories;
// only four SHA-256s are stored, not provider payload fixtures.
const legacyToolHashes = {
  practice: "e9951a8e20a40dbf7d0bd5a3bd68dda2b4d95e2d4efc06bfebe7de16baa820fb",
  prepared: "93396f5bb2b087bce7bda317b93dc8d3629d2c6a8e4c2ce490b04776ed431207",
  teacher: "390bf91f73b837c48d97735d813feb6a0b3a77882e36824915102381b007b352",
  unprepared:
    "12c1201cb18d06860191c0c182fb470a2ede0247f03ee0e304d855871503467e",
};
function toolHash(tools: ReturnType<typeof toolsFrom>): string {
  return createHash("sha256").update(JSON.stringify(tools)).digest("hex");
}
