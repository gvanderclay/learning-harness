import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { normalizeContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { debugCapture } from "./debug-capture.ts";
import { faux } from "./index.ts";

async function directory(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), "lh-debug-test-"));
  t.after(() => rm(path, { force: true, recursive: true }));
  return path;
}
async function lines(path: string) {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("capture is off by default and does no filesystem work", async (t) => {
  const root = await directory(t);
  assert.equal(debugCapture(undefined, "session"), undefined);
  assert.deepEqual(await readdir(root), []);
});

test("capture observes payload and raw events without changing payload; redacts nested credentials", async (t) => {
  const root = await directory(t);
  const payload = {
    headers: { authorization: "SECRET" },
    include: ["reasoning.encrypted_content"],
    input: [],
    instructions: "system",
    model: "faux-1",
    nested: {
      api_key: "SECRET",
      client_secret: "SECRET",
      refreshToken: "SECRET",
      session_token: "SECRET",
    },
    reasoning: { effort: "medium" },
    tools: [{ name: "probe" }],
  };
  const before = structuredClone(payload);
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      assert.equal(await options?.onPayload?.(payload, model), undefined);
      await options?.onProviderStreamEvent?.(
        {
          response: {
            incomplete_details: { reason: "max_output_tokens" },
            status: "incomplete",
          },
          type: "response.completed",
        },
        model
      );
      return fauxAssistantMessage("This session has been paused.");
    },
  ]);
  const run = debugCapture(root, "session")?.run({
    ctx: "teacher",
    turn: "turn:1",
  });
  assert.ok(run);
  run.note("run start");
  const stream = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] }),
    { reasoning: "medium" }
  );
  for await (const _event of stream) {
    /* Consume the faux turn. */
  }
  run.note("run end");
  assert.deepEqual(payload, before);
  const requests = await lines(join(root, "session/requests.jsonl"));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].payload.instructions, "system");
  assert.equal(requests[0].payload.nested.api_key, "[redacted]");
  assert.equal(requests[0].payload.nested.session_token, "[redacted]");
  assert.ok(!JSON.stringify(requests).includes("SECRET"));
  assert.equal(requests[0].turn, "turn:1");
  assert.equal(requests[0].session, "session");
  assert.equal(requests[0].ctx, "teacher");
  assert.equal(Object.hasOwn(requests[0], "toolCall"), false);
  const events = await lines(join(root, "session/events.jsonl"));
  assert.equal(events.find((line) => line.event)?.request, requests[0].request);
  assert.equal(
    events.find((line) => line.event)?.event.type,
    "response.completed"
  );
  await Promise.all(
    ["events.jsonl", "requests.jsonl"].map(async (file) => {
      assert.equal(
        (await stat(join(root, "session", file))).mode % 0o1000,
        0o600
      );
    })
  );
  assert.equal((await stat(join(root, "session"))).mode % 0o1000, 0o700);
  assert.equal((await stat(root)).mode % 0o1000, 0o700);
});

test("two PDF readers share the owning turn but preserve distinct tool call identity in every row", async (t) => {
  const root = await directory(t);
  const capture = debugCapture(root, "session");
  assert.ok(capture);
  const { runtime } = faux(
    Array.from(
      { length: 2 },
      () => async (_context, options, _state, model) => {
        await options?.onPayload?.({ model: model.id }, model);
        await options?.onProviderStreamEvent?.(
          { type: "response.done" },
          model
        );
        return fauxAssistantMessage("done");
      }
    )
  );
  await Promise.all(
    ["pdf-one", "pdf-two"].map(async (toolCall) => {
      const run = capture.run({
        ctx: "pdf-reader",
        toolCall,
        turn: "turn:tutor",
      });
      run.note("reader");
      await (
        await run.stream(runtime.stream)(
          runtime.model,
          normalizeContext({ messages: [] })
        )
      ).result();
    })
  );
  const files = await Promise.all(
    ["requests.jsonl", "events.jsonl"].map((file) =>
      lines(join(root, "session", file))
    )
  );
  for (const rows of files) {
    assert.deepEqual(
      new Set(rows.map((row) => row.toolCall)),
      new Set(["pdf-one", "pdf-two"])
    );
    assert.ok(
      rows.every((row) => row.ctx === "pdf-reader" && row.turn === "turn:tutor")
    );
  }
});

test("both capture files cap independently with one marker across recorder reconstruction", async (t) => {
  const root = await directory(t);
  for (let i = 0; i < 2; i += 1) {
    const run = debugCapture(root, "session", 1024)?.run({
      ctx: "prober",
      turn: "turn:1",
    });
    assert.ok(run);
    // Overflow requests first; events must still record until their own cap.
    const { runtime } = faux([
      async (_context, options, _state, model) => {
        await options?.onPayload?.({ instructions: "x".repeat(2000) }, model);
        return fauxAssistantMessage("done");
      },
    ]);
    // biome-ignore lint/performance/noAwaitInLoops: reconstruct the recorder only after the previous run has finished.
    const stream = await run.stream(runtime.stream)(
      runtime.model,
      normalizeContext({ messages: [] })
    );
    await stream.result();
    for (let n = 0; n < 20; n += 1) {
      run.note("x".repeat(100));
    }
  }
  const events = await lines(join(root, "session/events.jsonl"));
  assert.equal(
    events.filter((line) => line.note === "capture truncated").length,
    1
  );
  assert.ok((await stat(join(root, "session/events.jsonl"))).size <= 1024);
  assert.ok(events.some((line) => line.note === "request start"));
  const requests = await lines(join(root, "session/requests.jsonl"));
  assert.equal(
    requests.filter((line) => line.note === "capture truncated").length,
    1
  );
  assert.ok((await stat(join(root, "session/requests.jsonl"))).size <= 1024);
});

test("cyclic, BigInt, throwing serialization and filesystem errors never fail the turn", async (t) => {
  const root = await directory(t);
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      for (const event of [
        cyclic,
        1n,
        {
          toJSON() {
            throw new Error("bad event");
          },
        },
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: exercise each simulated provider event in stream order.
        await options?.onProviderStreamEvent?.(event, model);
        assert.equal(await options?.onPayload?.(event, model), undefined);
      }
      return fauxAssistantMessage("still running");
    },
  ]);
  const run = debugCapture(root, "session")?.run({
    ctx: "prober",
    turn: "turn:1",
  });
  assert.ok(run);
  const stream = await run.stream(runtime.stream)(
    runtime.model,
    normalizeContext({ messages: [] })
  );
  assert.equal((await stream.result()).stopReason, "stop");
  assert.equal(
    (await lines(join(root, "session/events.jsonl"))).filter(
      (line) => line.event?.captureError
    ).length,
    3
  );
  const blocked = join(root, "file");
  await writeFile(blocked, "not a directory");
  assert.doesNotThrow(() =>
    debugCapture(blocked, "session")
      ?.run({ ctx: "prober", turn: "turn:2" })
      .note("run start")
  );
});

test("capture refuses a symlinked session directory without touching its target", async (t) => {
  const root = await directory(t);
  const captures = join(root, "captures");
  const course = join(root, "course");
  await mkdir(captures);
  await mkdir(course, { mode: 0o755 });
  await chmod(course, 0o755);
  await symlink(course, join(captures, "session"));
  assert.doesNotThrow(() =>
    debugCapture(captures, "session")
      ?.run({ ctx: "prober", turn: "one" })
      .note("private")
  );
  assert.deepEqual(await readdir(course), []);
  assert.equal((await stat(course)).mode % 0o1000, 0o755);
});

test("capture repairs pre-existing directory and file permissions", async (t) => {
  const root = await directory(t);
  await mkdir(join(root, "session"), { mode: 0o755 });
  await Promise.all(
    [root, join(root, "session")].map((path) => chmod(path, 0o755))
  );
  await Promise.all(
    ["events.jsonl", "requests.jsonl"].map(async (name) => {
      const path = join(root, "session", name);
      await writeFile(path, "", { mode: 0o644 });
      await chmod(path, 0o644);
    })
  );
  const run = debugCapture(root, "session")?.run({
    ctx: "prober",
    turn: "one",
  });
  assert.ok(run);
  run.note("private");
  const { runtime } = faux([
    async (_context, options, _state, model) => {
      await options?.onPayload?.({ instructions: "private" }, model);
      return fauxAssistantMessage("done");
    },
  ]);
  await (
    await run.stream(runtime.stream)(
      runtime.model,
      normalizeContext({ messages: [] })
    )
  ).result();
  await Promise.all(
    [root, join(root, "session")].map(async (path) => {
      assert.equal((await stat(path)).mode % 0o1000, 0o700);
    })
  );
  await Promise.all(
    ["events.jsonl", "requests.jsonl"].map(async (name) => {
      assert.equal(
        (await stat(join(root, "session", name))).mode % 0o1000,
        0o600
      );
    })
  );
});
