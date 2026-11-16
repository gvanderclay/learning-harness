import assert from "node:assert/strict";
import { test } from "node:test";
import { type Api, type Model, normalizeContext } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import {
  allowedEnvironment,
  defaultThinking,
  faux,
  opencodeGo,
} from "./index.ts";

const context = normalizeContext({
  messages: [{ content: "Hello", role: "user", timestamp: 0 }],
});

test("thinking uses LearnHarness's first-supported order", () => {
  const base = faux([]).runtime.model;
  const cases: {
    readonly model: Model<Api>;
    readonly expected: string;
  }[] = [
    { expected: "medium", model: { ...base, reasoning: true } },
    {
      expected: "low",
      model: { ...base, reasoning: true, thinkingLevelMap: { medium: null } },
    },
    {
      expected: "high",
      model: {
        ...base,
        reasoning: true,
        thinkingLevelMap: { low: null, medium: null },
      },
    },
    {
      expected: "minimal",
      model: {
        ...base,
        reasoning: true,
        thinkingLevelMap: { high: null, low: null, medium: null },
      },
    },
    {
      expected: "xhigh",
      model: {
        ...base,
        reasoning: true,
        thinkingLevelMap: {
          high: null,
          low: null,
          medium: null,
          minimal: null,
          xhigh: "xhigh",
        },
      },
    },
    {
      expected: "max",
      model: {
        ...base,
        reasoning: true,
        thinkingLevelMap: {
          high: null,
          low: null,
          max: "max",
          medium: null,
          minimal: null,
        },
      },
    },
    { expected: "off", model: { ...base, reasoning: false } },
    {
      expected: "off",
      model: {
        ...base,
        reasoning: true,
        thinkingLevelMap: {
          high: null,
          low: null,
          medium: null,
          minimal: null,
          off: null,
        },
      },
    },
  ];
  for (const { model, expected } of cases) {
    assert.equal(defaultThinking(model), expected);
  }
});

test("faux streams scripted responses and keeps queues isolated", async () => {
  const scripted = [
    fauxAssistantMessage("First"),
    fauxAssistantMessage("Second"),
  ];
  const first = faux(scripted);
  const second = faux([fauxAssistantMessage("Independent")]);
  assert.equal(first.remainingResponses(), 2);
  const firstStream = await first.runtime.stream(first.runtime.model, context);
  assert.deepEqual((await firstStream.result()).content, [
    { text: "First", type: "text" },
  ]);
  const secondStream = await first.runtime.stream(first.runtime.model, context);
  assert.deepEqual((await secondStream.result()).content, [
    { text: "Second", type: "text" },
  ]);
  assert.equal(first.remainingResponses(), 0);
  assert.equal(second.remainingResponses(), 1);
  assert.equal(scripted.length, 2);
});

test("faux applies request policy while preserving session options", async () => {
  const controller = new AbortController();
  const scripted = faux([
    (_context, options) => {
      assert.equal(options?.cacheRetention, "short");
      assert.equal(options?.maxTokens, scripted.runtime.model.maxTokens);
      assert.equal(options?.reasoning, undefined);
      assert.equal(options?.transport, "sse");
      assert.equal(options?.signal, controller.signal);
      assert.equal(options?.sessionId, "session-1");
      return fauxAssistantMessage("Done");
    },
  ]);
  const stream = await scripted.runtime.stream(
    scripted.runtime.model,
    context,
    {
      cacheRetention: "long",
      maxTokens: 1,
      reasoning: "high",
      sessionId: "session-1",
      signal: controller.signal,
      transport: "auto",
    }
  );
  assert.equal((await stream.result()).stopReason, "stop");
});

test("OpenCode rejects unknown models and missing explicit credentials", async () => {
  await assert.rejects(opencodeGo({ apiKey: "test-key", modelId: "missing" }));
  await assert.rejects(opencodeGo({ apiKey: "  ", modelId: "gpt-6-luna" }));
});

test("OpenCode request payload ignores ambient cache retention", async (t) => {
  const original = process.env.PI_CACHE_RETENTION;
  t.after(() => {
    if (original === undefined) {
      delete process.env.PI_CACHE_RETENTION;
    } else {
      process.env.PI_CACHE_RETENTION = original;
    }
  });
  const runtime = await opencodeGo({
    apiKey: "explicit-key",
    modelId: "gpt-6-luna",
  });
  assert.equal(runtime.model.provider, "opencode-go");
  assert.equal(runtime.thinking, "medium");
  const payloads: unknown[] = [];
  const keys: (string | null)[] = [];
  async function capture(retention: string) {
    process.env.PI_CACHE_RETENTION = retention;
    const stream = await runtime.stream(runtime.model, context, {
      fetch: (_url, init) => {
        keys.push(new Headers(init?.headers).get("authorization"));
        return Promise.resolve(
          new Response("test request stopped", { status: 400 })
        );
      },
      maxRetries: 0,
      onPayload: (requestPayload) => {
        payloads.push(requestPayload);
      },
    });
    assert.equal((await stream.result()).stopReason, "error");
  }
  await capture("long");
  await capture("short");
  assert.equal(payloads.length, 2);
  assert.deepEqual(payloads[0], payloads[1]);
  assert.deepEqual(keys, ["Bearer explicit-key", "Bearer explicit-key"]);
  const [payload] = payloads;
  assert.ok(payload && typeof payload === "object");
  assert.ok("prompt_cache_retention" in payload);
  assert.equal(payload.prompt_cache_retention, undefined);
  assert.ok("max_output_tokens" in payload);
  assert.equal(payload.max_output_tokens, runtime.model.maxTokens);
  assert.ok("reasoning" in payload);
  assert.deepEqual(payload.reasoning, { effort: "medium", summary: "auto" });
});

test("launch environment includes only named variables without mutating input", () => {
  const input = {
    ANTHROPIC_API_KEY: "no",
    CLAUDE_CONFIG_DIR: "/home/learner/.claude-custom",
    HOME: "/home/learner",
    LANG: "en_US.UTF-8",
    LC_ALL: "",
    LC_CTYPE: "UTF-8",
    LH_OTHER: "no",
    LOGNAME: "learner",
    NODE_OPTIONS: "--import=untrusted",
    OPENAI_API_KEY: "no",
    OPENCODE_API_KEY: "key",
    OTHER: "no",
    PATH: "/usr/bin",
    PI_CACHE_RETENTION: "long",
    TMPDIR: "/tmp/learner",
    TZ: "UTC",
    USER: "learner",
  };
  const expected = {
    CLAUDE_CONFIG_DIR: "/home/learner/.claude-custom",
    HOME: "/home/learner",
    LANG: "en_US.UTF-8",
    LC_ALL: "",
    LC_CTYPE: "UTF-8",
    LOGNAME: "learner",
    OPENCODE_API_KEY: "key",
    PATH: "/usr/bin",
    TMPDIR: "/tmp/learner",
    TZ: "UTC",
    USER: "learner",
  };
  assert.deepEqual(allowedEnvironment(input), expected);
  assert.equal(input.PI_CACHE_RETENTION, "long");
  assert.deepEqual(allowedEnvironment({ PATH: undefined }), {});
});
