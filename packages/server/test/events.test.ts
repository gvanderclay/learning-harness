import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { get } from "node:http";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  type StreamEvent,
  StreamEventSchema,
  schemas,
} from "@learning-harness/contract";
import { Value } from "typebox/value";
import { serve } from "../src/index.ts";
import { streamFeed } from "../src/stream.ts";
import { groundedServerJourney, serverQuestions } from "./grounded.ts";
import {
  command,
  create,
  fixture,
  guide,
  headers,
  settled,
  snapshot,
  sourceFolder,
  token,
} from "./support.ts";

const eventContent = /text[/]event-stream/u;
const closedError = /closed/u;

function* repeat<T>(next: () => Promise<T>): Generator<Promise<T>> {
  for (;;) {
    yield next();
  }
}

const context = Object.fromEntries(
  schemas().map((schema) => {
    assert.ok("$id" in schema && typeof schema.$id === "string");
    return [schema.$id, schema];
  })
);

async function listen(
  app: Awaited<ReturnType<typeof fixture>>["app"]
): Promise<string> {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  assert.ok(address && typeof address !== "string");
  assert.equal(address.address, "127.0.0.1");
  return `http://127.0.0.1:${address.port}`;
}

async function connection(t: TestContext, base: string, id: string) {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const response = await fetch(`${base}/v1/sessions/${id}/events`, {
    headers,
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", eventContent);
  assert.equal(response.headers.get("cache-control"), "no-cache");
  assert.ok(response.body);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  async function* frames(): AsyncGenerator<string> {
    let pending = "";
    for await (const chunk of repeat(() => reader.read())) {
      assert.equal(
        chunk.done,
        false,
        "The stream ended before its next frame."
      );
      pending += decoder.decode(chunk.value, { stream: true });
      let end = pending.indexOf("\n\n");
      while (end !== -1) {
        yield pending.slice(0, end);
        pending = pending.slice(end + 2);
        end = pending.indexOf("\n\n");
      }
    }
  }
  const framed = frames();
  async function frame(): Promise<string> {
    const item = await framed.next();
    assert.ok(!item.done);
    return item.value;
  }
  async function event(): Promise<StreamEvent> {
    for await (const value of repeat(frame)) {
      if (value.startsWith(":")) {
        continue;
      }
      const [name, data] = value.split("\n");
      assert.ok(data);
      assert.ok(data.startsWith("data: "));
      const parsed: unknown = JSON.parse(data.slice(6));
      assert.ok(
        Value.Check(context, StreamEventSchema, parsed),
        JSON.stringify(parsed)
      );
      assert.equal(name, `event: ${parsed.type}`);
      return parsed;
    }
    throw new Error("No event received.");
  }
  return { controller, event, frame, reader };
}

test("loopback SSE is snapshot-first, gap-free across concurrent acceptance, framed, and sends idle comments", {
  timeout: 10_000,
}, async (t) => {
  const { app, sessions, labs } = await fixture(t, [
    fauxAssistantMessage("Completed text with a newline.\nAnd a second line."),
  ]);
  const id = await create(app);
  const base = await listen(app);
  const stream = await connection(t, base, id);
  assert.equal(
    (await command(app, id, "m", { kind: "message", text: "Start." }))
      .statusCode,
    202
  );
  const first = await stream.event();
  assert.ok(first.type === "snapshot");
  const history = new Map(
    first.snapshot.history.map((item) => [item.id, item])
  );
  const seen: StreamEvent[] = [first];
  let started = false;
  for await (const event of repeat(stream.event)) {
    seen.push(event);
    if (event.type === "agent_start") {
      started = true;
    }
    if (event.type === "message_end") {
      history.set(event.item.id, event.item);
    }
    if (event.type === "agent_end" && started) {
      break;
    }
  }
  assert.equal(started, true);
  assert.deepEqual([...history.values()], (await snapshot(app, id)).history);
  assert.ok(
    seen.some(
      (event) => event.type === "text_delta" && event.text.includes("\n")
    )
  );
  assert.ok(
    (
      await readFile(
        join(labs, ".learning-harness", "sessions", `${id}.json`),
        "utf8"
      )
    ).includes("Completed text")
  );
  for await (const keepAlive of repeat(stream.frame)) {
    if (keepAlive.startsWith(":")) {
      assert.equal(keepAlive, ": keep-alive");
      break;
    }
  }
  stream.controller.abort();
  await assert.rejects(stream.reader.read());
  await settled(sessions, id);
  const reconnect = await connection(t, base, id);
  const replacement = await reconnect.event();
  assert.ok(replacement.type === "snapshot");
  assert.deepEqual(replacement.snapshot.history, [...history.values()]);
  assert.equal((await reconnect.event()).type, "agent_end");
  reconnect.controller.abort();
});

test("wire question streaming never sends arguments or the solution before a committed answer", {
  timeout: 10_000,
}, async (t) => {
  const source = await sourceFolder(t);
  const journey = groundedServerJourney(
    {
      ability: "Explain why concurrent misses multiply database work",
      assessment: {
        forLearner: "- You can follow independent cache reads.",
        strands: [{ assessment: "Understands fan-out.", strand: "expiry" }],
      },
      closingText: "Your starting-point assessment is saved.",
      expectation: "Names concurrent misses and the shared read.",
      goal: "Understand cache fan-out.",
      guide,
      guidePath: "guide.md",
      questions: serverQuestions,
    },
    (_context: Context) => fauxAssistantMessage("Your answer is saved.")
  );
  const { app } = await fixture(
    t,
    Array.from({ length: 12 }, () => journey),
    {},
    undefined,
    source
  );
  const id = await create(app);
  const stream = await connection(t, await listen(app), id);
  assert.equal((await stream.event()).type, "snapshot");
  assert.equal((await stream.event()).type, "agent_end");
  await command(app, id, "m", { kind: "message", text: "Start." });
  const seen: StreamEvent[] = [];
  for await (const event of repeat(stream.event)) {
    seen.push(event);
    if (event.type === "agent_end") {
      break;
    }
  }
  const asked = seen.find((event) => event.type === "question");
  assert.ok(asked?.type === "question");
  assert.ok(seen.some((event) => event.type === "tool_call_start"));
  const explanation = serverQuestions[0]?.explanation ?? "";
  assert.ok(!JSON.stringify(seen).includes(explanation));
  assert.ok(!JSON.stringify(seen).includes("correctAnswer"));
  assert.equal(seen.at(-2)?.type, "question");
  await command(app, id, "a", {
    answer: { kind: "submit", values: ["many"] },
    kind: "answer",
    question: asked.question.id,
  });
  let revealed = false;
  for await (const event of repeat(stream.event)) {
    if (
      event.type === "message_end" &&
      event.item.kind === "question" &&
      event.item.id === asked.question.id
    ) {
      assert.ok(event.item.answer);
      assert.ok(event.item.reveal?.kind === "probe");
      assert.equal(event.item.reveal.explanation, explanation);
      revealed = true;
    }
    if (event.type === "agent_end") {
      break;
    }
  }
  assert.equal(revealed, true);
  stream.controller.abort();
});

test("disconnect releases the feed while another stream still sees the turn; shutdown terminates active streams and aborts the provider", {
  timeout: 10_000,
}, async (t) => {
  const reached = Promise.withResolvers<void>();
  const { app, core } = await fixture(t, [
    async (_context, options) => {
      reached.resolve();
      await new Promise<void>((resolve) =>
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        })
      );
      return fauxAssistantMessage("Interrupted.");
    },
  ]);
  const id = await create(app);
  const base = await listen(app);
  const first = await connection(t, base, id);
  await first.event();
  await first.event();
  first.controller.abort();
  await assert.rejects(first.reader.read());
  const active = await connection(t, base, id);
  await active.event();
  await active.event();
  await command(app, id, "m", { kind: "message", text: "Start." });
  await reached.promise;
  assert.equal((await active.event()).type, "message_end");
  assert.equal((await active.event()).type, "agent_start");
  await app.close();
  await assert.rejects(active.reader.read());
  assert.equal(core.state.callCount, 1);
});

test("reconnect during a run receives lifecycle and replacement progress rather than saving partial text", {
  timeout: 10_000,
}, async (t) => {
  const { app } = await fixture(
    t,
    [fauxAssistantMessage("Accumulated progress ".repeat(30))],
    {
      tokenSize: { max: 1, min: 1 },
      tokensPerSecond: 100,
    }
  );
  const id = await create(app);
  const base = await listen(app);
  const first = await connection(t, base, id);
  await first.event();
  await first.event();
  await command(app, id, "m", { kind: "message", text: "Start." });
  for await (const event of repeat(first.event)) {
    if (event.type === "text_delta") {
      break;
    }
  }
  const resumed = await connection(t, base, id);
  const initial = await resumed.event();
  assert.ok(initial.type === "snapshot");
  assert.equal(
    initial.snapshot.history.filter(
      (item) => item.kind === "text" && item.author === "tutor"
    ).length,
    0
  );
  assert.equal((await resumed.event()).type, "agent_start");
  const progress = await resumed.event();
  assert.ok(progress.type === "text_delta");
  assert.equal(progress.mode, "replace");
  assert.ok(progress.text.length > 0);
  const aborted = await app.inject({
    headers,
    method: "POST",
    url: `/v1/sessions/${id}/abort`,
  });
  assert.equal(aborted.statusCode, 202);
  first.controller.abort();
  resumed.controller.abort();
});

test("serve owns a loopback listener and closing it releases the session store", {
  timeout: 10_000,
}, async (t) => {
  const { sessions } = await fixture(t);
  const server = await serve({ bearerToken: token, sessions });
  t.after(() => server.close());
  const health = await fetch(`http://127.0.0.1:${server.port}/health`);
  assert.deepEqual(await health.json(), { ready: true });
  await server.close();
  await assert.rejects(
    sessions.createLearning({ createId: "closed", mechanics: "choice" }),
    closedError
  );
});

test("a real paused TCP client cannot delay durable saves and is dropped at the drain deadline", {
  timeout: 15_000,
}, async (t) => {
  const text = "database fan-out ".repeat(1_000_000);
  const { app, sessions, labs } = await fixture(
    t,
    [fauxAssistantMessage(text)],
    { tokenSize: { max: text.length, min: text.length } }
  );
  const id = await create(app);
  const base = await listen(app);
  const serverClosed = Promise.withResolvers<void>();
  app.server.once("connection", (socket) =>
    socket.once("close", () => serverClosed.resolve())
  );
  const paused = await new Promise<import("node:http").IncomingMessage>(
    (resolve, reject) => {
      const request = get(
        `${base}/v1/sessions/${id}/events`,
        { headers },
        (response) => {
          response.pause();
          resolve(response);
        }
      );
      request.once("error", reject);
      t.after(() => request.destroy());
    }
  );
  t.after(() => paused.destroy());
  await command(app, id, "large", { kind: "message", text: "Start." });
  await settled(sessions, id);
  const saved = await readFile(
    join(labs, ".learning-harness", "sessions", `${id}.json`),
    "utf8"
  );
  assert.ok(saved.includes(text));
  await serverClosed.promise;
  paused.destroy();
  await app.close();
});

test("stream adapter sanitizes errors and closes a feed when its socket disconnects", async (t) => {
  const { app } = await fixture(t);
  const closed = Promise.withResolvers<void>();
  app.get("/test-stream", async (_request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { "content-type": "text/event-stream" });
    await streamFeed({
      feed: {
        close: () => closed.resolve(),
        events: (async function* () {
          yield await Promise.resolve({
            message: token,
            retryable: true,
            type: "error",
          } as const);
        })(),
      },
      keepAliveMs: 20,
      response: reply.raw,
      streams: new Set(),
    });
  });
  const response = await fetch(`${await listen(app)}/test-stream`, { headers });
  const body = await response.text();
  assert.ok(!body.includes(token));
  assert.ok(body.includes("Reopen before retrying."));
  await closed.promise;
});
