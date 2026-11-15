import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeContext, type Usage } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { completeAssistant, faux } from "./index.ts";

const context = normalizeContext({
  messages: [{ content: "Check this.", role: "user", timestamp: 0 }],
});
const outage = () =>
  fauxAssistantMessage("", {
    errorMessage: "Mistral API error (502): <!DOCTYPE html>Bad gateway",
    stopReason: "error",
  });

test("one complete-style 502 retries the unchanged request, reauthorizes and accounts every response", async () => {
  const scripted = faux([
    outage(),
    (current) => {
      assert.ok(
        !current.messages.some((message) => message.role === "assistant")
      );
      return fauxAssistantMessage("Accepted.");
    },
  ]);
  const calls: Usage[] = [];
  let grants = 0;
  const result = await completeAssistant(
    { ...scripted.runtime, retryBaseDelayMs: 0 },
    context,
    {},
    {
      beforeCall: () => {
        grants += 1;
        return Promise.resolve();
      },
      onResponse: (response) => calls.push(response.usage),
    }
  );
  assert.equal(result.stopReason, "stop");
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(grants, 2);
  assert.equal(calls.length, 2);
});

test("a non-retryable complete-style error fails immediately", async () => {
  const scripted = faux([
    fauxAssistantMessage("", {
      errorMessage: "401 Unauthorized",
      stopReason: "error",
    }),
    fauxAssistantMessage("Unused."),
  ]);
  const result = await completeAssistant(
    { ...scripted.runtime, retryBaseDelayMs: 0 },
    context
  );
  assert.equal(result.stopReason, "error");
  assert.equal(scripted.remainingResponses(), 1);
});

test("aborting complete-style backoff starts no further request", async () => {
  const stop = new AbortController();
  const scripted = faux([outage(), fauxAssistantMessage("Unused.")]);
  const result = await completeAssistant(
    { ...scripted.runtime, retryBaseDelayMs: 60_000 },
    context,
    { signal: stop.signal },
    { onResponse: () => stop.abort() }
  );
  assert.equal(result.stopReason, "aborted");
  assert.equal(scripted.remainingResponses(), 1);
});

test("complete-style retries exhaust after three retries", async () => {
  const scripted = faux([
    outage(),
    outage(),
    outage(),
    outage(),
    fauxAssistantMessage("Unused."),
  ]);
  const result = await completeAssistant(
    { ...scripted.runtime, retryBaseDelayMs: 0 },
    context
  );
  assert.equal(result.stopReason, "error");
  assert.equal(scripted.remainingResponses(), 1);
});
