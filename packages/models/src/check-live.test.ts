import assert from "node:assert/strict";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { checkLive } from "./check-live.ts";
import { faux } from "./index.ts";

test("live check withholds unexpected error details", async () => {
  const output: string[] = [];
  const errors: string[] = [];
  const ok = await checkLive(
    () => Promise.reject(new Error("sentinel-secret")),
    (message) => output.push(message),
    (message) => errors.push(message)
  );
  assert.equal(ok, false);
  assert.deepEqual(output, []);
  assert.deepEqual(errors, [
    "Live request failed; error details are withheld.",
  ]);
});

test("live check uses one request and truncates the reply", async () => {
  const response = "x".repeat(201);
  const scripted = faux([
    (_context, options) => {
      assert.equal(options?.maxRetries, 0);
      return fauxAssistantMessage(response);
    },
  ]);
  const output: string[] = [];
  const errors: string[] = [];
  assert.equal(
    await checkLive(
      () => Promise.resolve(scripted.runtime),
      (message) => output.push(message),
      (message) => errors.push(message)
    ),
    true
  );
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(errors.length, 0);
  assert.ok(output[0]?.includes(`Reply: ${"x".repeat(200)}\nToken usage:`));
  assert.ok(!output[0]?.includes(response));
});

test("live check withholds stream error messages", async () => {
  const scripted = faux([
    fauxAssistantMessage("", {
      errorMessage: "sentinel-secret",
      stopReason: "error",
    }),
  ]);
  const errors: string[] = [];
  assert.equal(
    await checkLive(
      () => Promise.resolve(scripted.runtime),
      () => assert.fail("unexpected output"),
      (message) => errors.push(message)
    ),
    false
  );
  assert.deepEqual(errors, [
    "Live request failed; error details are withheld.",
  ]);
});
