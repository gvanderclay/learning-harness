import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, before, test } from "node:test";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  fauxAssistantMessage,
  fauxToolCall,
  type Message,
} from "@earendil-works/pi-ai";
import { INTERRUPTED_TEXT, recoverRecord } from "../src/recovery.ts";
import type { StreamEvent } from "../src/schemas.ts";
import { type SessionRecord, SessionStore } from "../src/store.ts";

// Ticket 06: the backend runs as a child process (scripts/crash-child.ts) and
// is killed with SIGKILL, so no handler, flush or close runs.

const token = "crash-token";
const auth = { authorization: `Bearer ${token}` };
const LAB = "cache-stampede";
const child = join(import.meta.dirname, "..", "scripts", "crash-child.ts");
let labsDir: string;
let store: SessionStore;
const children: ChildProcess[] = [];

before(async () => {
  labsDir = await mkdtemp(join(tmpdir(), "lh-spike-crash-"));
  store = new SessionStore(labsDir, LAB);
});
after(async () => {
  for (const proc of children) {
    if (proc.exitCode === null && proc.signalCode === null) {
      proc.kill("SIGKILL");
    }
  }
  await rm(labsDir, { force: true, recursive: true });
});

interface Backend {
  base: string;
  /** SIGKILL, then wait for the exit. */
  kill(): Promise<void>;
  /** Resolves when the child prints this line. */
  line(text: string): Promise<void>;
  proc: ChildProcess;
}

async function backend(): Promise<Backend> {
  const proc = spawn(process.execPath, [child], {
    env: { ...process.env, LH_LAB: LAB, LH_LABS_DIR: labsDir, LH_TOKEN: token },
    stdio: ["ignore", "pipe", "inherit"],
  });
  children.push(proc);
  const lines: string[] = [];
  const waiters: { text: string; resolve: () => void }[] = [];
  const port = new Promise<number>((resolve, reject) => {
    proc.once("exit", (code) => reject(new Error(`child exited ${code}`)));
    createInterface({ input: proc.stdout as NodeJS.ReadableStream }).on(
      "line",
      (line) => {
        lines.push(line);
        if (line.startsWith("{")) {
          resolve((JSON.parse(line) as { port: number }).port);
        }
        for (const w of waiters.filter((x) => x.text === line)) {
          w.resolve();
        }
      }
    );
  });
  return {
    base: `http://127.0.0.1:${await port}`,
    async kill() {
      const exited = once(proc, "exit");
      proc.kill("SIGKILL");
      const [code, signal] = await exited;
      assert.equal(code, null);
      assert.equal(signal, "SIGKILL");
    },
    line(text: string) {
      if (lines.includes(text)) {
        return Promise.resolve();
      }
      return new Promise((resolve) => waiters.push({ resolve, text }));
    },
    proc,
  };
}

/** Reads SSE frames from one connection. */
function sse(response: Response) {
  assert.equal(response.status, 200);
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
          .find((l) => l.startsWith("data: "));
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
    async nextOf(type: StreamEvent["type"]): Promise<StreamEvent> {
      for (;;) {
        const event = await next();
        if (event.type === type) {
          return event;
        }
      }
    },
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

const connect = (base: string, id: string, signal: AbortSignal) =>
  fetch(`${base}/sessions/${id}/events`, { headers: auth, signal });

const post = (url: string, body: unknown) =>
  fetch(url, {
    body: JSON.stringify(body),
    headers: { ...auth, "content-type": "application/json" },
    method: "POST",
  });

const readRecord = async (id: string): Promise<SessionRecord> =>
  JSON.parse(await readFile(store.path(id), "utf8")) as SessionRecord;

/**
 * Every call of a completed generation has exactly one result in its own
 * batch (the toolResult messages right after it), every result sits in the
 * batch of the call it answers, and only `open` calls at the record's end
 * may lack one.
 */
function assertBatchesClosed(
  messages: AgentMessage[],
  open: string[] = []
): void {
  const owned = new Set<number>();
  messages.forEach((m, i) => {
    if (
      m.role !== "assistant" ||
      m.stopReason === "error" ||
      m.stopReason === "aborted"
    ) {
      return;
    }
    const batch: string[] = [];
    let end = i + 1;
    for (let r = messages[end]; r?.role === "toolResult"; r = messages[end]) {
      batch.push(r.toolCallId);
      owned.add(end);
      end += 1;
    }
    const calls = m.content.flatMap((c) =>
      c.type === "toolCall" ? [c.id] : []
    );
    for (const id of batch) {
      assert.ok(
        calls.includes(id),
        `result ${id} after message ${i} answers no call of it`
      );
    }
    for (const id of calls) {
      const count = batch.filter((b) => b === id).length;
      if (count === 0 && end === messages.length && open.includes(id)) {
        continue;
      }
      assert.equal(
        count,
        1,
        `call ${id} in message ${i} has ${count} results in its batch`
      );
    }
  });
  messages.forEach((m, i) => {
    if (m.role === "toolResult") {
      assert.ok(owned.has(i), `result at ${i} belongs to no batch`);
    }
  });
}

const deltas = (events: StreamEvent[]) =>
  events.flatMap((e) => (e.type === "text_delta" ? [e.delta] : [])).join("");

test("B1: SIGKILL after a turn ends on a quiz; after restart the question is pending, re-sent, and answering continues", {
  timeout: 30_000,
}, async () => {
  const id = "b1";
  const first = await backend();
  const c1 = new AbortController();
  const s1 = sse(await connect(first.base, id, c1.signal));
  assert.equal(
    (await post(`${first.base}/sessions/${id}/messages`, { text: "quiz" }))
      .status,
    202
  );
  const turn = await s1.until();
  assert.ok(
    turn.some((e) => e.type === "question" && e.toolCallId === "quiz-crash")
  );
  await first.kill();

  const crashed = await readRecord(id);
  assert.equal(crashed.questions.length, 1);
  assert.equal(crashed.questions[0]?.answer, undefined);
  assert.equal(crashed.messages.at(-1)?.role, "assistant");

  const second = await backend();
  const c2 = new AbortController();
  const s2 = sse(await connect(second.base, id, c2.signal));
  const resent = await s2.next();
  assert.ok(resent.type === "question" && resent.toolCallId === "quiz-crash");
  assert.equal(resent.questionType, "predict");
  // Reload left the pending call open: no interrupted result was added.
  const reloaded = await readRecord(id);
  assert.deepEqual(reloaded.messages, crashed.messages);
  assertBatchesClosed(reloaded.messages, ["quiz-crash"]);
  assert.equal(
    (await post(`${second.base}/sessions/${id}/messages`, { text: "hi" }))
      .status,
    409
  );

  const answered = await post(
    `${second.base}/sessions/${id}/questions/quiz-crash/answer`,
    { confidence: 70, dontKnow: false, values: ["many"] }
  );
  assert.equal(answered.status, 200);
  assert.equal(((await answered.json()) as { correct: boolean }).correct, true);
  // B4 on the answer path: the continued turn is running, so another message is refused.
  assert.equal(
    (await post(`${second.base}/sessions/${id}/messages`, { text: "too soon" }))
      .status,
    409
  );
  const next = await s2.until();
  assert.match(deltas(next), /^Continued after the quiz result/u);
  const done = await readRecord(id);
  assert.deepEqual(
    done.messages.map((m) => m.role),
    ["system", "user", "assistant", "toolResult", "assistant"]
  );
  const result = done.messages[3] as Message;
  assert.ok(
    result.role === "toolResult" &&
      result.toolCallId === "quiz-crash" &&
      !result.isError
  );
  assert.equal(done.questions[0]?.answer?.confidence, 70);
  assertBatchesClosed(done.messages);
  c1.abort();
  c2.abort();
  await second.kill();
});

test("B2: SIGKILL during a slow non-question tool call; reload closes it as interrupted", {
  timeout: 30_000,
}, async () => {
  const id = "b2";
  const first = await backend();
  const c1 = new AbortController();
  sse(await connect(first.base, id, c1.signal));
  assert.equal(
    (await post(`${first.base}/sessions/${id}/messages`, { text: "slow tool" }))
      .status,
    202
  );
  await first.line("slow_step started");
  await first.kill();

  // The crash left the call without a result.
  const crashed = await readRecord(id);
  assert.deepEqual(
    crashed.messages.map((m) => m.role),
    ["system", "user", "assistant"]
  );
  const call = (crashed.messages[2] as AssistantMessage).content.find(
    (c) => c.type === "toolCall"
  );
  assert.ok(
    call?.type === "toolCall" &&
      call.id === "slow-1" &&
      call.name === "slow_step"
  );

  const second = await backend();
  const c2 = new AbortController();
  const s2 = sse(await connect(second.base, id, c2.signal));
  // The SSE handler awaits the load, so the repaired record is on disk once it answers.
  const repaired = await readRecord(id);
  assert.deepEqual(
    repaired.messages.map((m) => m.role),
    ["system", "user", "assistant", "toolResult"]
  );
  const closed = repaired.messages[3] as Message;
  assert.ok(closed.role === "toolResult");
  assert.equal(closed.toolCallId, "slow-1");
  assert.equal(closed.toolName, "slow_step");
  assert.equal(closed.isError, true);
  assert.deepEqual(closed.content, [{ text: INTERRUPTED_TEXT, type: "text" }]);
  assertBatchesClosed(repaired.messages);

  // The repaired record continues: a new message runs a normal turn.
  assert.equal(
    (await post(`${second.base}/sessions/${id}/messages`, { text: "go on" }))
      .status,
    202
  );
  const turn = await s2.until();
  assert.ok(!turn.some((e) => e.type === "error"), JSON.stringify(turn));
  assert.equal(deltas(turn), "You said: go on");
  const continued = await readRecord(id);
  assert.deepEqual(
    continued.messages.map((m) => m.role),
    ["system", "user", "assistant", "toolResult", "user", "assistant"]
  );
  assertBatchesClosed(continued.messages);
  c1.abort();
  c2.abort();
  await second.kill();
});

test("B2, repeated call id: a reused id cannot borrow an older call's result; both crashed calls are closed", {
  timeout: 30_000,
}, async () => {
  const id = "b2-repeat";
  const ids = (record: SessionRecord) =>
    record.messages.flatMap((m) =>
      m.role === "toolResult" ? [m.toolCallId] : []
    );
  for (let round = 1; round <= 2; round += 1) {
    const proc = await backend();
    const c = new AbortController();
    sse(await connect(proc.base, id, c.signal));
    assert.equal(
      (
        await post(`${proc.base}/sessions/${id}/messages`, {
          text: "slow tool",
        })
      ).status,
      202
    );
    await proc.line("slow_step started");
    await proc.kill();
    c.abort();
  }
  const crashed = await readRecord(id);
  // Round 1's call was closed when round 2 loaded; round 2's call is dangling.
  assert.deepEqual(ids(crashed), ["slow-1"]);
  assert.equal(crashed.messages.at(-1)?.role, "assistant");

  const last = await backend();
  const c = new AbortController();
  sse(await connect(last.base, id, c.signal));
  const repaired = await readRecord(id);
  assert.deepEqual(
    repaired.messages.map((m) => m.role),
    [
      "system",
      "user",
      "assistant",
      "toolResult",
      "user",
      "assistant",
      "toolResult",
    ]
  );
  assert.deepEqual(ids(repaired), ["slow-1", "slow-1"]);
  for (const result of repaired.messages.filter(
    (m) => m.role === "toolResult"
  )) {
    assert.ok(result.role === "toolResult" && result.isError);
    assert.deepEqual(result.content, [
      { text: INTERRUPTED_TEXT, type: "text" },
    ]);
  }
  assertBatchesClosed(repaired.messages);
  c.abort();
  await last.kill();
});

test("B3 and B4: SIGKILL mid-stream keeps the learner's message; a second message mid-turn got 409", {
  timeout: 30_000,
}, async () => {
  const id = "b3";
  const first = await backend();
  const c1 = new AbortController();
  const s1 = sse(await connect(first.base, id, c1.signal));
  assert.equal(
    (await post(`${first.base}/sessions/${id}/messages`, { text: "stream" }))
      .status,
    202
  );
  await s1.nextOf("text_delta");
  await s1.nextOf("text_delta");
  // B4: a second message while the turn streams.
  const refused = await post(`${first.base}/sessions/${id}/messages`, {
    text: "second",
  });
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), {
    error: "a turn is already running",
  });
  await s1.nextOf("text_delta");
  await first.kill();

  const crashed = await readRecord(id);
  assert.deepEqual(
    crashed.messages.map((m) => m.role),
    ["system", "user"]
  );
  assert.equal((crashed.messages[1] as Message).content, "stream");

  const second = await backend();
  const c2 = new AbortController();
  const s2 = sse(await connect(second.base, id, c2.signal));
  assert.deepEqual((await readRecord(id)).messages, crashed.messages);
  assert.equal(
    (await post(`${second.base}/sessions/${id}/messages`, { text: "again" }))
      .status,
    202
  );
  assert.equal(deltas(await s2.until()), "You said: again");
  assert.deepEqual(
    (await readRecord(id)).messages.map((m) => m.role),
    ["system", "user", "user", "assistant"]
  );
  c1.abort();
  c2.abort();
  await second.kill();
});

const quizArgs = {
  correctAnswer: "a",
  explanation: "Because.",
  options: [
    { label: "A", value: "a" },
    { label: "B", value: "b" },
  ],
  question: "Which?",
  type: "check",
};

function recordWith(messages: AgentMessage[]): SessionRecord {
  return { ...new SessionStore("x", "y").create("r"), messages };
}

const assistant = (
  calls: Parameters<typeof fauxToolCall>[],
  stopReason: AssistantMessage["stopReason"] = "toolUse"
) =>
  fauxAssistantMessage(
    calls.map((c) => fauxToolCall(...c)),
    { stopReason }
  );

const resultFor = (toolCallId: string): AgentMessage => ({
  content: [{ text: "ok", type: "text" }],
  isError: false,
  role: "toolResult",
  timestamp: 3,
  toolCallId,
  toolName: "slow_step",
});

const shapeOf = (record: SessionRecord) =>
  record.messages.map((m) =>
    m.role === "toolResult" ? `result:${m.toolCallId}` : m.role
  );

/** Runs recovery twice: the second pass must change nothing. */
function recoverTwice(record: SessionRecord) {
  const first = recoverRecord(record);
  const messages = JSON.stringify(record.messages);
  const questions = JSON.stringify(record.questions);
  assert.deepEqual(recoverRecord(record), { closed: [], reposed: [] });
  assert.equal(JSON.stringify(record.messages), messages);
  assert.equal(JSON.stringify(record.questions), questions);
  return first;
}

test("recoverRecord: closes dangling calls in place, re-poses an unsaved quiz, skips error and aborted generations, and is idempotent", () => {
  const record = recordWith([
    { content: "hi", role: "user", timestamp: 1 },
    assistant([["slow_step", {}, { id: "old" }]]),
    { content: "later", role: "user", timestamp: 2 },
    assistant([["slow_step", {}, { id: "failed" }]], "error"),
    assistant([["slow_step", {}, { id: "stopped" }]], "aborted"),
    assistant([
      ["slow_step", {}, { id: "done" }],
      ["slow_step", {}, { id: "late" }],
      ["quiz", quizArgs, { id: "q-unsaved" }],
      ["quiz", { ...quizArgs, correctAnswer: "zzz" }, { id: "q-bad" }],
    ]),
    resultFor("done"),
  ]);
  assert.deepEqual(recoverTwice(record), {
    closed: ["old", "late", "q-bad"],
    reposed: ["q-unsaved"],
  });
  assert.deepEqual(shapeOf(record), [
    "user",
    "assistant",
    "result:old",
    "user",
    "assistant",
    "assistant",
    "assistant",
    "result:done",
    "result:late",
    "result:q-bad",
  ]);
  assert.equal(record.questions.length, 1);
  assert.equal(record.questions[0]?.toolCallId, "q-unsaved");
  assert.deepEqual(record.questions[0]?.correctValues, ["a"]);
});

test("recoverRecord: an aborted generation's calls stay unclosed, even alone at the record's end", () => {
  const record = recordWith([
    { content: "hi", role: "user", timestamp: 1 },
    assistant(
      [
        ["slow_step", {}, { id: "a1" }],
        ["quiz", quizArgs, { id: "q-ab" }],
      ],
      "aborted"
    ),
  ]);
  assert.deepEqual(recoverTwice(record), { closed: [], reposed: [] });
  assert.deepEqual(shapeOf(record), ["user", "assistant"]);
  assert.equal(record.questions.length, 0);
});

test("recoverRecord: quiz calls execution would reject are closed, not re-posed", () => {
  const { explanation: _dropped, ...withoutExplanation } = quizArgs;
  const cases: [string, AgentMessage][] = [
    [
      "schema-invalid",
      assistant([["quiz", { ...quizArgs, type: "maybe" }, { id: "q" }]]),
    ],
    ["missing field", assistant([["quiz", withoutExplanation, { id: "q" }]])],
    [
      "null arguments",
      {
        ...assistant([]),
        content: [
          {
            arguments: null as unknown as Record<string, never>,
            id: "q",
            name: "quiz",
            type: "toolCall",
          },
        ],
      },
    ],
    ["length stop", assistant([["quiz", quizArgs, { id: "q" }]], "length")],
  ];
  for (const [name, message] of cases) {
    const record = recordWith([
      { content: "hi", role: "user", timestamp: 1 },
      message,
    ]);
    assert.deepEqual(
      recoverTwice(record),
      { closed: ["q"], reposed: [] },
      name
    );
    assert.equal(record.questions.length, 0, name);
    const closed = record.messages.at(-1);
    assert.ok(closed?.role === "toolResult" && closed.isError, name);
    assert.deepEqual(
      closed.content,
      [{ text: INTERRUPTED_TEXT, type: "text" }],
      name
    );
    assertBatchesClosed(record.messages);
  }
});

test("recoverRecord: a reused id is matched within its own batch, not by an older result", () => {
  const record = recordWith([
    { content: "one", role: "user", timestamp: 1 },
    assistant([["slow_step", {}, { id: "slow-1" }]]),
    resultFor("slow-1"),
    { content: "two", role: "user", timestamp: 2 },
    assistant([["slow_step", {}, { id: "slow-1" }]]),
  ]);
  assert.deepEqual(recoverTwice(record), { closed: ["slow-1"], reposed: [] });
  assert.deepEqual(shapeOf(record), [
    "user",
    "assistant",
    "result:slow-1",
    "user",
    "assistant",
    "result:slow-1",
  ]);
  assertBatchesClosed(record.messages);
});
