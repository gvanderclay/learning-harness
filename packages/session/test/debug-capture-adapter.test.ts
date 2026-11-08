import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type Credential, getSystemMessageText } from "@earendil-works/pi-ai";
import {
  CredentialFileStore,
  chatgpt,
  type ModelRuntime,
} from "@learning-harness/models";
import { debugSession } from "../src/debug-timeline.ts";
import { Sessions } from "../src/index.ts";
import { doneArgs, labsDirectory, promptsDirectory, send } from "./support.ts";

const PAUSED = "This session has been paused.";
const PROBER_TOOLS = [
  "probe",
  "ask_user_question",
  "read",
  "ls",
  "find",
  "grep",
  "probe_done",
];
const TEACHER_TOOLS = [
  "quiz",
  "ask_user_question",
  "plan_init",
  "lab_list",
  "lab_read",
  "read",
  "ls",
  "find",
  "grep",
];
const SYNTHETIC_ACCESS = "offline-access-sentinel";

/** Never reads any file, environment credential or refresh endpoint. */
class SyntheticCredentials extends CredentialFileStore {
  // biome-ignore lint/style/useThisInClassMethods: override must bypass all credential I/O.
  override read(provider: string): Promise<Credential> {
    assert.equal(provider, "openai");
    return Promise.resolve({
      access: SYNTHETIC_ACCESS,
      clientId: "offline-client",
      expires: Date.now() + 86_400_000,
      refresh: "offline-refresh-sentinel",
      scopes: ["api.responses.write"],
      type: "oauth",
    });
  }

  // biome-ignore lint/style/useThisInClassMethods: reject the base class refresh/write path.
  override modify(): Promise<never> {
    throw new Error("Synthetic OAuth must never refresh or write credentials");
  }
}

/** Real Responses event parsing over an entirely in-memory SSE transport. */
function responseStream(index: number): Response {
  const tool = index === 1;
  const item = tool
    ? {
        arguments: JSON.stringify(doneArgs),
        call_id: "call_1",
        id: "fc_1",
        name: "probe_done",
        status: "completed",
        type: "function_call",
      }
    : {
        content: [{ annotations: [], text: PAUSED, type: "output_text" }],
        id: `msg_${index}`,
        role: "assistant",
        status: "completed",
        type: "message",
      };
  const reasoning = {
    encrypted_content: "opaque",
    id: `rs_${index}`,
    summary: [{ text: "Considering the next step.", type: "summary_text" }],
    type: "reasoning",
  };
  const events = [
    { response: { id: `resp_${index}`, output: [] }, type: "response.created" },
    {
      item: { ...reasoning, summary: [] },
      output_index: 0,
      type: "response.output_item.added",
    },
    { item: reasoning, output_index: 0, type: "response.output_item.done" },
    {
      item: tool
        ? { ...item, arguments: "" }
        : { ...item, content: [], status: "in_progress" },
      output_index: 1,
      type: "response.output_item.added",
    },
    { item, output_index: 1, type: "response.output_item.done" },
    {
      response: {
        id: `resp_${index}`,
        output: [reasoning, item],
        status: "completed",
        usage: {
          input_tokens: 1200,
          input_tokens_details: { cached_tokens: 512 },
          output_tokens: 10,
          output_tokens_details: { reasoning_tokens: index === 1 ? 7 : 0 },
          total_tokens: 1210,
        },
      },
      type: "response.completed",
    },
  ];
  return new Response(
    events
      .map(
        (event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
      )
      .join(""),
    { headers: { "content-type": "text/event-stream" } }
  );
}

async function runAdapter(t: TestContext, captures: string | undefined) {
  const labs = await labsDirectory(t);
  const real = await chatgpt({
    credentials: new SyntheticCredentials(join(labs, "never-read.json")),
    modelId: "gpt-6.1-sol",
  });
  assert.equal(real.model.provider, "openai");
  assert.equal(real.model.api, "openai-responses");
  const bodies: Record<string, unknown>[] = [];
  const prompts: string[] = [];
  const models: ModelRuntime = {
    ...real,
    stream: (model, context, options) => {
      assert.equal(options?.onPayload !== undefined, captures !== undefined);
      assert.equal(
        options?.onProviderStreamEvent !== undefined,
        captures !== undefined
      );
      const [system] = context.messages;
      assert.ok(system?.role === "system");
      prompts.push(getSystemMessageText(system));
      return real.stream(model, context, {
        ...options,
        fetch: (_url, init) => {
          bodies.push(JSON.parse(String(init?.body)));
          assert.ok(bodies.length <= 3, "unexpected adapter request");
          return Promise.resolve(responseStream(bodies.length));
        },
        maxRetries: 0,
      });
    },
  };
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models,
    promptsDirectory,
    ...(captures ? { debugCaptureDirectory: captures } : {}),
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "real-adapter",
    mechanics: "choice",
  });
  await send(session, "start", { kind: "message", text: "Explain caches" });
  const { record } = session.view();
  assert.equal(
    record.turn.kind === "settled" && record.turn.outcome,
    "complete"
  );
  assert.equal(
    bodies.length,
    3,
    "prober, probe close and automatic teacher wake"
  );
  assert.ok(record.entries.some((entry) => entry.kind === "probe-handoff"));
  const path = join(labs, ".learning-harness/sessions", `${session.id}.json`);
  const saved = JSON.parse(await readFile(path, "utf8"));
  assert.ok(
    saved.entries.some(
      (entry: { kind: string }) => entry.kind === "probe-handoff"
    ),
    "handoff is durable"
  );
  const assistants = record.entries.filter(
    (entry) => entry.kind === "assistant"
  );
  assert.equal(assistants.length, 3);
  return { assistants, bodies, id: session.id, path, prompts };
}

async function lines(path: string) {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("real ChatGPT Responses adapter captures exact wire bodies across durable prober-to-teacher handoff", async (t) => {
  t.mock.method(globalThis, "fetch", () => {
    throw new Error("Network forbidden in adapter fixture");
  });
  const root = await mkdtemp(join(tmpdir(), "lh-adapter-capture-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const enabled = await runAdapter(t, root);
  const disabled = await runAdapter(t, undefined);
  const returned = (run: typeof enabled) =>
    run.assistants.map(({ message }) => ({
      rawStopReason: message.rawStopReason,
      stopReason: message.stopReason,
      usage: message.usage,
    }));
  assert.deepEqual(returned(enabled), returned(disabled));
  assert.deepEqual(
    enabled.assistants.map(({ message }) => message.stopReason),
    ["toolUse", "stop", "stop"]
  );
  assert.deepEqual(
    enabled.assistants.map(({ message }) => message.rawStopReason),
    ["completed", "completed", "completed"]
  );
  assert.deepEqual(
    enabled.assistants.map(({ message }) => message.usage.reasoning),
    [7, 0, 0]
  );
  assert.deepEqual(
    enabled.assistants.map(({ message }) => message.usage.cacheRead),
    [512, 512, 512]
  );
  const requests = await lines(join(root, enabled.id, "requests.jsonl"));
  assert.deepEqual(
    requests.map((row) => row.ctx),
    ["prober", "prober", "teacher"]
  );
  assert.deepEqual(
    requests.map((row) => row.payload),
    enabled.bodies
  );
  assert.deepEqual(
    requests.map((row) => row.turn),
    enabled.assistants.map((entry) => entry.turn)
  );
  assert.equal(new Set(requests.map((row) => row.request)).size, 3);
  const events = await lines(join(root, enabled.id, "events.jsonl"));
  for (const request of requests) {
    assert.ok(
      events.some(
        (row) =>
          row.request === request.request &&
          row.ctx === request.ctx &&
          row.event?.type === "response.completed"
      )
    );
  }
  assert.ok(!JSON.stringify([requests, events]).includes(SYNTHETIC_ACCESS));
  const timeline = await debugSession({
    capturesDirectory: root,
    fullSystem: true,
    labsDirectory: "unused",
    target: enabled.path,
  });
  for (const prompt of enabled.prompts) {
    assert.ok(prompt.length > 0);
    assert.ok(
      timeline.includes(prompt),
      "exact prompt text from model context"
    );
    assert.ok(
      timeline.includes(
        `sha256 ${createHash("sha256").update(prompt).digest("hex")}; length: ${prompt.length} characters.`
      )
    );
  }
  assert.ok(timeline.includes(`Tools: ${PROBER_TOOLS.join(", ")}.`));
  assert.ok(timeline.includes(`Tools: ${TEACHER_TOOLS.join(", ")}.`));
  assert.ok(timeline.includes("message count: 1."));
});
