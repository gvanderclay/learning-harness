// Adapted from LearnHarness cb25c8e, tests/claude-code-context-window.test.ts (AGPL-3.0).
import assert from "node:assert/strict";
import test from "node:test";
import { ContextWindowProbe } from "../src/claude-code/context-window.ts";

function setup() {
  const writes: {
    type: string;
    request_id: string;
    request: Record<string, string>;
  }[] = [];
  const windows: number[] = [];
  let prompts = 0;
  const probe = new ContextWindowProbe(
    (line) => writes.push(JSON.parse(line)),
    () => {
      prompts += 1;
    },
    (tokens) => windows.push(tokens)
  );
  probe.start();
  const reply = (index: number, body: unknown, subtype = "success") =>
    probe.handle({
      response: {
        request_id: writes[index]?.request_id,
        response: body,
        subtype,
      },
      type: "control_response",
    });
  return { probe, prompts: () => prompts, reply, windows, writes };
}

test("control initialization precedes a summary-only query; neither needs user input or a model request", () => {
  const p = setup();
  assert.deepEqual(p.writes[0]?.request, { subtype: "initialize" });
  assert.equal(p.prompts(), 0);
  p.reply(0, {});
  assert.deepEqual(p.writes[1]?.request, {
    detail: "summary",
    subtype: "get_context_usage",
  });
  assert.equal(p.prompts(), 1, "conversation does not wait for metadata");
  assert.notEqual(p.writes[0]?.request_id, p.writes[1]?.request_id);
  p.probe.handle({
    response: {
      request_id: "foreign",
      response: { maxTokens: 999 },
      subtype: "success",
    },
    type: "control_response",
  });
  assert.deepEqual(p.windows, []);
  p.reply(1, { maxTokens: 200_000, rawMaxTokens: 1_000_000 });
  assert.deepEqual(
    p.windows,
    [200_000],
    "effective maxTokens, not an assumed nominal window"
  );
  p.reply(0, {});
  p.reply(1, { maxTokens: 1 });
  assert.equal(p.prompts(), 1);
  assert.deepEqual(p.windows, [200_000]);
  p.probe.close();
});

test("metadata unavailable before first response can be queried again locally; stale/closed replies are ignored", () => {
  const p = setup();
  p.reply(0, {});
  p.reply(1, {}, "error");
  assert.equal(p.prompts(), 1);
  assert.deepEqual(p.windows, []);
  p.probe.refresh();
  assert.deepEqual(p.writes[2]?.request, {
    detail: "summary",
    subtype: "get_context_usage",
  });
  p.reply(1, { maxTokens: 1 });
  assert.deepEqual(p.windows, []);
  p.reply(2, { maxTokens: 200_000 });
  assert.deepEqual(p.windows, [200_000]);
  p.probe.refresh();
  p.probe.close();
  p.reply(3, { maxTokens: 999_999 });
  assert.deepEqual(p.windows, [200_000]);
  assert.equal(p.prompts(), 1);
});

for (const tokens of [
  null,
  undefined,
  0,
  -1,
  1.5,
  Number.POSITIVE_INFINITY,
  Number.MAX_SAFE_INTEGER + 1,
  "200000",
]) {
  test(`invalid summary budget ${tokens} remains unknown without failing the prompt`, () => {
    const p = setup();
    p.reply(0, {});
    p.reply(1, { maxTokens: tokens });
    assert.deepEqual(p.windows, []);
    assert.equal(p.prompts(), 1);
    p.probe.close();
  });
}

test("initialization errors/timeouts fall back to ordinary prompt delivery; close cancels the timer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const error = setup();
  error.reply(0, undefined, "error");
  assert.equal(error.prompts(), 1);
  assert.equal(error.writes.length, 1);
  error.probe.close();
  const timeout = setup();
  t.mock.timers.tick(5000);
  assert.equal(timeout.prompts(), 1);
  assert.equal(timeout.writes.length, 1);
  timeout.reply(0, {});
  assert.equal(timeout.writes.length, 1);
  timeout.probe.close();
  const closed = setup();
  closed.probe.close();
  t.mock.timers.tick(5000);
  assert.equal(closed.prompts(), 0);
});
