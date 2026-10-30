import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import type { FastifyInstance } from "fastify";
import type { StreamEvent } from "../src/schemas.ts";
import { startServer } from "../src/server.ts";
import { SessionStore } from "../src/store.ts";

const token = "test-token";
const reply =
  "The faux provider streams this reply in several small text deltas.";
let app: FastifyInstance;
let base: string;
let labsDir: string;

before(async () => {
  labsDir = await mkdtemp(join(tmpdir(), "lh-spike-server-"));
  app = await startServer({
    port: 0,
    session: {
      replies: () => fauxAssistantMessage(reply),
      store: new SessionStore(labsDir, "lab"),
      tokensPerSecond: 200,
    },
    token,
  });
  const address = app.server.address() as AddressInfo;
  base = `http://127.0.0.1:${address.port}`;
});
after(async () => {
  await app.close();
  await rm(labsDir, { force: true, recursive: true });
});

const auth = { authorization: `Bearer ${token}` };
const send = (
  session: string,
  text: string,
  headers: Record<string, string> = auth
) =>
  fetch(`${base}/sessions/${session}/messages`, {
    body: JSON.stringify({ text }),
    headers: { ...headers, "content-type": "application/json" },
    method: "POST",
  });

test("listens on 127.0.0.1 only", () => {
  assert.equal((app.server.address() as AddressInfo).address, "127.0.0.1");
});

test("rejects requests without the token, with a wrong one, or without the Bearer prefix", async () => {
  const rejected = [
    {},
    { authorization: "Bearer nope" },
    { authorization: token },
    { authorization: `Basic ${token}` },
    { authorization: `bearer ${token}` },
  ];
  for (const headers of rejected) {
    assert.equal((await send("s0", "hi", headers)).status, 401);
    const events = await fetch(`${base}/sessions/s0/events`, { headers });
    assert.equal(events.status, 401);
    assert.equal((await fetch(`${base}/health`, { headers })).status, 401);
  }
  const health = await fetch(`${base}/health`, { headers: auth });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
});

async function readEvents(response: Response): Promise<StreamEvent[]> {
  assert.ok(response.body);
  const decoder = new TextDecoder();
  const events: StreamEvent[] = [];
  let buffer = "";
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let end = buffer.indexOf("\n\n");
    while (end !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const data = frame.split("\n").find((line) => line.startsWith("data: "));
      if (data) {
        const event = JSON.parse(data.slice(6)) as StreamEvent;
        events.push(event);
        if (event.type === "agent_end") {
          return events;
        }
      }
      end = buffer.indexOf("\n\n");
    }
  }
  return events;
}

test("streams the session's text deltas over SSE; a second message mid-turn gets 409", async () => {
  const controller = new AbortController();
  const stream = await fetch(`${base}/sessions/s1/events`, {
    headers: auth,
    signal: controller.signal,
  });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get("content-type") ?? "", /text\/event-stream/u);
  const collected = readEvents(stream);

  const accepted = await send("s1", "hello");
  assert.equal(accepted.status, 202);
  assert.deepEqual(await accepted.json(), { accepted: true });
  assert.equal((await send("s1", "again")).status, 409);

  const events = await collected;
  controller.abort();
  const deltas = events.flatMap((e) =>
    e.type === "text_delta" ? [e.delta] : []
  );
  assert.ok(deltas.length > 1, `expected several deltas, got ${deltas.length}`);
  assert.equal(deltas.join(""), reply);
  assert.deepEqual(
    events.find((e) => e.type === "message_end"),
    {
      text: reply,
      type: "message_end",
    }
  );
});
