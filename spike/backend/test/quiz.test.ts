import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Agent } from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  createFauxCore,
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  getSystemMessageText,
  type Message,
  Type,
} from "@earendil-works/pi-ai";
import type { FastifyInstance } from "fastify";
import { initialSystemMessage, joinedTeachPrompt } from "../src/prompts.ts";
import {
  gradeAnswer,
  QUESTION_POSED,
  questionPosedThisTurn,
  quizTool,
} from "../src/quiz.ts";
import type { StreamEvent } from "../src/schemas.ts";
import { startServer } from "../src/server.ts";
import { type SessionRecord, SessionStore } from "../src/store.ts";

const token = "test-token";
const auth = { authorization: `Bearer ${token}` };
let labsDir: string;
let store: SessionStore;
const script: FauxResponseStep[] = [];
const servers: FastifyInstance[] = [];

async function server(sessionStore: SessionStore = store): Promise<string> {
  const app = await startServer({
    port: 0,
    session: {
      replies: () => script.shift() ?? fauxAssistantMessage("(script ran out)"),
      store: sessionStore,
      tokensPerSecond: 500,
    },
    token,
  });
  servers.push(app);
  return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}

before(async () => {
  labsDir = await mkdtemp(join(tmpdir(), "lh-spike-quiz-"));
  store = new SessionStore(labsDir, "cache-stampede");
});
after(async () => {
  for (const app of servers) {
    await app.close();
  }
  await rm(labsDir, { force: true, recursive: true });
});

/** Reads SSE frames from one connection; `until` collects up to the next agent_end. */
function sse(response: Response) {
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const queued: StreamEvent[] = [];
  async function next(): Promise<StreamEvent> {
    while (queued.length === 0) {
      const { done, value } = await reader.read();
      if (done) {
        throw new Error("stream ended");
      }
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const data = buffer
          .slice(0, end)
          .split("\n")
          .find((line) => line.startsWith("data: "));
        buffer = buffer.slice(end + 2);
        if (data) {
          queued.push(JSON.parse(data.slice(6)) as StreamEvent);
        }
        end = buffer.indexOf("\n\n");
      }
    }
    return queued.shift() as StreamEvent;
  }
  return {
    next,
    async until(): Promise<StreamEvent[]> {
      const events: StreamEvent[] = [];
      for (;;) {
        const event = await next();
        events.push(event);
        if (event.type === "agent_end") {
          return events;
        }
      }
    },
  };
}

const post = (url: string, body: unknown) =>
  fetch(url, {
    body: JSON.stringify(body),
    headers: { ...auth, "content-type": "application/json" },
    method: "POST",
  });

const readRecord = async (id: string): Promise<SessionRecord> =>
  JSON.parse(await readFile(store.path(id), "utf8")) as SessionRecord;

const quizArgs = {
  correctAnswer: "many",
  explanation: "Every miss before the refill lands queries the database.",
  options: [
    { label: "One query", value: "one" },
    { label: "One query per concurrent miss", value: "many" },
    { label: "None", value: "none" },
  ],
  question: "How many database queries run before the refill lands?",
  type: "predict",
};

test("the teach prompt is LearnHarness's composition: base, teacher files, shared appendix", () => {
  const joined = joinedTeachPrompt();
  assert.equal(getSystemMessageText(initialSystemMessage()), joined);
  const order = [
    "# The agent",
    "# The method — two principles",
    "# Teach — one step at a time",
    "# The two questions — predict, then check",
    "# Question principles",
    "## Voice",
    "## Accuracy",
    "## The thinking fields",
    "## The question tools",
    "## Confidence",
    "## Learner files",
    "## Formatting",
  ].map((heading) => joined.indexOf(heading));
  assert.ok(order.every((at) => at >= 0));
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b)
  );
  assert.ok(!joined.includes("plan_init"));
  assert.equal(joined.split("\n\n---\n\n").length, 12);
});

test("a quiz ends the turn unexecuted; the answer is saved, then continues the session", {
  timeout: 10_000,
}, async () => {
  const base = await server();
  const id = "quiz-flow";
  const seen: { onDisk: SessionRecord; context: Message[] }[] = [];
  const capture =
    (reply: AssistantMessage): FauxResponseStep =>
    async (context) => {
      seen.push({ context: context.messages, onDisk: await readRecord(id) });
      return reply;
    };
  script.push(
    // An ungradeable quiz: rejected back to the model, which retries in the same turn.
    capture(
      fauxAssistantMessage(
        fauxToolCall(
          "quiz",
          { ...quizArgs, correctAnswer: "lots" },
          { id: "bad-call" }
        ),
        { stopReason: "toolUse" }
      )
    ),
    capture(
      fauxAssistantMessage(
        [
          fauxText("Predict first."),
          fauxToolCall("quiz", quizArgs, { id: "quiz-1" }),
        ],
        { stopReason: "toolUse" }
      )
    ),
    capture(fauxAssistantMessage("You said one query per miss. Right."))
  );

  const controller = new AbortController();
  const stream = sse(
    await fetch(`${base}/sessions/${id}/events`, {
      headers: auth,
      signal: controller.signal,
    })
  );
  const sent = await post(`${base}/sessions/${id}/messages`, {
    text: "teach me stampedes",
  });
  assert.equal(sent.status, 202);

  const first = await stream.until();
  // The learner's message was on disk before the first model request.
  assert.deepEqual(
    seen[0]?.onDisk.messages.map((m) => m.role),
    ["system", "user"]
  );
  assert.equal(
    first.flatMap((e) => (e.type === "text_delta" ? [e.delta] : [])).join(""),
    "Predict first."
  );
  const question = first.find((e) => e.type === "question");
  assert.ok(question && question.type === "question");
  assert.equal(question.toolCallId, "quiz-1");
  assert.equal(question.questionType, "predict");
  assert.equal(question.question, quizArgs.question);
  assert.equal(question.multiSelect, false);
  assert.deepEqual(question.options.map((o) => o.value).sort(), [
    "many",
    "none",
    "one",
  ]);
  assert.ok(!JSON.stringify(question).includes(quizArgs.explanation));
  assert.ok(!("correctAnswer" in question));
  assert.deepEqual(
    first.slice(-2).map((e) => e.type),
    ["question", "agent_end"]
  );

  // The record ends at the unanswered call and holds the pending question.
  const pending = await readRecord(id);
  assert.deepEqual(
    pending.messages.map((m) => m.role),
    ["system", "user", "assistant", "toolResult", "assistant"]
  );
  const rejected = pending.messages[3] as Message;
  assert.ok(rejected.role === "toolResult" && rejected.isError);
  const last = pending.messages.at(-1) as Message;
  assert.ok(
    last.role === "assistant" &&
      last.content.some((c) => c.type === "toolCall" && c.id === "quiz-1")
  );
  assert.equal(pending.questions.length, 1);
  assert.equal(pending.questions[0]?.answer, undefined);
  assert.deepEqual(pending.questions[0]?.correctValues, ["many"]);
  assert.ok(!JSON.stringify(pending).includes(QUESTION_POSED));
  assert.equal(
    getCurrentSystemPrompt(pending.messages as Message[]),
    joinedTeachPrompt()
  );
  assert.deepEqual(
    getCurrentTools(pending.messages as Message[]).map((t) => t.name),
    ["quiz"]
  );

  // The question blocks new messages; bad and unknown answers are refused.
  assert.equal(
    (await post(`${base}/sessions/${id}/messages`, { text: "hi" })).status,
    409
  );
  const answerUrl = `${base}/sessions/${id}/questions/quiz-1/answer`;
  for (const bad of [
    { confidence: 50, dontKnow: true, values: [] },
    { dontKnow: false, values: ["many"] },
    { confidence: 50, dontKnow: false, values: ["nope"] },
    { confidence: 50, dontKnow: false, values: ["many", "one"] },
    { confidence: 101, dontKnow: false, values: ["many"] },
  ]) {
    assert.equal((await post(answerUrl, bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(
    (
      await post(`${base}/sessions/${id}/questions/nope/answer`, {
        dontKnow: true,
        values: [],
      })
    ).status,
    404
  );

  const answered = await post(answerUrl, {
    confidence: 70,
    dontKnow: false,
    thinking: "  each miss goes to the db  ",
    values: ["many"],
  });
  assert.equal(answered.status, 200);
  assert.deepEqual(await answered.json(), {
    correct: true,
    correctValues: ["many"],
    explanation: quizArgs.explanation,
  });

  const second = await stream.until();
  assert.equal(
    second.flatMap((e) => (e.type === "text_delta" ? [e.delta] : [])).join(""),
    "You said one query per miss. Right."
  );
  // The answer was saved before the next request, and arrived as the tool result.
  const third = seen[2];
  assert.ok(third);
  const saved = third.onDisk.messages.at(-1) as Message;
  assert.ok(saved.role === "toolResult" && saved.toolCallId === "quiz-1");
  assert.equal(third.onDisk.questions[0]?.answer?.confidence, 70);
  const sentOn = third.context.at(-1) as Message;
  assert.ok(sentOn.role === "toolResult" && sentOn.toolCallId === "quiz-1");
  assert.equal(sentOn.isError, false);
  const index =
    pending.questions[0]?.options.findIndex((o) => o.value === "many") ?? -9;
  assert.deepEqual(
    JSON.parse(
      sentOn.content[0]?.type === "text" ? sentOn.content[0].text : ""
    ),
    {
      answers: [{ index: index + 1, label: "One query per concurrent miss" }],
      confidence: 70,
      correct: true,
      kind: "quiz",
      thinking: "each miss goes to the db",
    }
  );
  assert.equal(
    (await post(answerUrl, { dontKnow: true, values: [] })).status,
    409
  );
  const done = await readRecord(id);
  assert.deepEqual(
    done.messages.map((m) => m.role),
    [
      "system",
      "user",
      "assistant",
      "toolResult",
      "assistant",
      "toolResult",
      "assistant",
    ]
  );
  assert.equal(done.questions[0]?.answer?.thinking, "each miss goes to the db");
  controller.abort();
});

test("after a restart the open question is sent again and an I-don't-know answer continues it", {
  timeout: 10_000,
}, async () => {
  const id = "quiz-restart";
  script.push(
    fauxAssistantMessage(
      fauxToolCall("quiz", { ...quizArgs, type: "check" }, { id: "quiz-2" }),
      { stopReason: "toolUse" }
    )
  );
  const first = await server();
  const c1 = new AbortController();
  const s1 = sse(
    await fetch(`${first}/sessions/${id}/events`, {
      headers: auth,
      signal: c1.signal,
    })
  );
  await post(`${first}/sessions/${id}/messages`, { text: "go" });
  await s1.until();
  c1.abort();
  await servers.at(-1)?.close();

  let context: Message[] = [];
  script.push((ctx) => {
    context = ctx.messages;
    return fauxAssistantMessage("A genuine gap.");
  });
  const second = await server();
  const c2 = new AbortController();
  const s2 = sse(
    await fetch(`${second}/sessions/${id}/events`, {
      headers: auth,
      signal: c2.signal,
    })
  );
  const resent = await s2.next();
  assert.ok(resent.type === "question" && resent.toolCallId === "quiz-2");
  assert.equal(resent.questionType, "check");
  const answered = await post(
    `${second}/sessions/${id}/questions/quiz-2/answer`,
    { dontKnow: true, thinking: "no idea", values: [] }
  );
  assert.equal(answered.status, 200);
  assert.equal(
    ((await answered.json()) as { correct: boolean }).correct,
    false
  );
  await s2.until();
  const result = context.at(-1) as Message;
  assert.ok(result.role === "toolResult");
  assert.deepEqual(
    JSON.parse(
      result.content[0]?.type === "text" ? result.content[0].text : ""
    ),
    { dontKnow: true, kind: "quiz", thinking: "no idea" }
  );
  // Reload declared no extra tool fix-up: still one system message.
  assert.equal(context.filter((m) => m.role === "system").length, 1);
  c2.abort();
});

test("string-encoded options are coerced for execution and for the record alike", {
  timeout: 10_000,
}, async () => {
  const base = await server();
  const id = "quiz-string-options";
  let context: Message[] = [];
  script.push(
    fauxAssistantMessage(
      fauxToolCall(
        "quiz",
        { ...quizArgs, options: JSON.stringify(quizArgs.options) },
        { id: "quiz-s" }
      ),
      { stopReason: "toolUse" }
    ),
    (ctx) => {
      context = ctx.messages;
      return fauxAssistantMessage("Continued.");
    }
  );
  const controller = new AbortController();
  const stream = sse(
    await fetch(`${base}/sessions/${id}/events`, {
      headers: auth,
      signal: controller.signal,
    })
  );
  assert.equal(
    (await post(`${base}/sessions/${id}/messages`, { text: "go" })).status,
    202
  );
  const first = await stream.until();
  assert.ok(!first.some((e) => e.type === "error"), JSON.stringify(first));
  const question = first.find((e) => e.type === "question");
  assert.ok(question?.type === "question");
  assert.deepEqual(question.options.map((o) => o.value).sort(), [
    "many",
    "none",
    "one",
  ]);
  const pending = await readRecord(id);
  // Pi keeps the raw string in the call; the question entry holds the coerced options.
  const call = (pending.messages.at(-1) as AssistantMessage).content.find(
    (c) => c.type === "toolCall"
  );
  assert.equal(
    typeof (call?.type === "toolCall" ? call.arguments.options : undefined),
    "string"
  );
  assert.deepEqual(pending.questions[0]?.correctValues, ["many"]);
  assert.equal(pending.questions[0]?.options.length, 3);
  const answered = await post(
    `${base}/sessions/${id}/questions/quiz-s/answer`,
    { confidence: 90, dontKnow: false, values: ["many"] }
  );
  assert.equal(answered.status, 200);
  assert.equal(((await answered.json()) as { correct: boolean }).correct, true);
  const second = await stream.until();
  assert.equal(
    second.flatMap((e) => (e.type === "text_delta" ? [e.delta] : [])).join(""),
    "Continued."
  );
  const result = context.at(-1) as Message;
  assert.ok(result.role === "toolResult" && result.toolCallId === "quiz-s");
  controller.abort();
});

/** A store whose loads are slow, so first requests overlap while the record loads. */
class SlowStore extends SessionStore {
  loads = 0;
  override async load(id: string): Promise<SessionRecord | undefined> {
    this.loads += 1;
    await new Promise((resolve) => setTimeout(resolve, 50));
    return super.load(id);
  }
}

test("overlapping first requests share one record load and lose no messages", {
  timeout: 10_000,
}, async () => {
  const slow = new SlowStore(labsDir, "cache-stampede");
  const base = await server(slow);
  const id = "overlap";
  script.push(fauxAssistantMessage("One reply."));
  const controller = new AbortController();
  const [events, a, b] = await Promise.all([
    fetch(`${base}/sessions/${id}/events`, {
      headers: auth,
      signal: controller.signal,
    }),
    post(`${base}/sessions/${id}/messages`, { text: "first" }),
    post(`${base}/sessions/${id}/messages`, { text: "second" }),
  ]);
  assert.equal(slow.loads, 1);
  assert.deepEqual([a.status, b.status].sort(), [202, 409]);
  await sse(events).until();
  const record = await readRecord(id);
  const users = record.messages.filter((m) => m.role === "user");
  assert.equal(users.length, 1);
  assert.deepEqual(
    record.messages.map((m) => m.role),
    ["system", "user", "assistant"]
  );
  controller.abort();
});

test("a quiz beside another tool call still ends the run after that turn", {
  timeout: 10_000,
}, async () => {
  const faux = createFauxCore({});
  let other = 0;
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall("note", {}, { id: "note-1" }),
        fauxToolCall("quiz", quizArgs, { id: "quiz-m" }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("must not be requested"),
  ]);
  const agent = new Agent({
    finishTurn: (turn) =>
      questionPosedThisTurn(turn) ? { action: "end" } : undefined,
    initialState: {
      model: faux.getModel(),
      tools: [
        quizTool,
        {
          description: "Note something.",
          execute: () => {
            other += 1;
            return Promise.resolve({
              content: [{ text: "noted", type: "text" }],
              details: {},
            });
          },
          label: "note",
          name: "note",
          parameters: Type.Object({}),
        },
      ],
    },
    streamFn: faux.streamSimple,
  });
  await agent.prompt("go");
  assert.equal(faux.state.callCount, 1);
  assert.equal(other, 1);
  assert.deepEqual(
    agent.state.messages
      .filter((m) => m.role === "toolResult")
      .map((m) => m.toolCallId),
    ["note-1", "quiz-m"]
  );
});

test("multi-select is graded as an exact set", () => {
  const options = [
    { label: "A", value: "a" },
    { label: "B", value: "b" },
    { label: "C", value: "c" },
  ];
  const grade = (values: string[]) =>
    gradeAnswer(options, ["a", "c"], true, {
      confidence: 50,
      dontKnow: false,
      values,
    });
  const both = grade(["c", "a"]);
  assert.ok(typeof both !== "string" && both.correct);
  const one = grade(["a"]);
  assert.ok(typeof one !== "string" && !one.correct);
  const extra = grade(["a", "b", "c"]);
  assert.ok(typeof extra !== "string" && !extra.correct);
});
