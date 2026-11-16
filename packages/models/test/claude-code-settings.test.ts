import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isRetryableAssistantError } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { ClaudeCodeStatus } from "../src/claude-code/contract.ts";
import {
  installationMessage,
  installationRunError,
} from "../src/claude-code/installation.ts";
import {
  CredentialFileStore,
  ModelSettings,
  providerErrorMessage,
} from "../src/index.ts";

const statuses: ClaudeCodeStatus[] = [
  { minimumVersion: "2.1.259", state: "not-found", version: null },
  { minimumVersion: "2.1.259", state: "version-unchecked", version: null },
  { minimumVersion: "2.1.259", state: "update-required", version: "2.1.258" },
  { minimumVersion: "2.1.259", state: "meets-minimum", version: "2.1.322" },
];

for (const status of statuses) {
  test(`Settings reports ${status.state}, not authentication, and validates CLI aliases for every task`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "claude-settings-"));
    t.after(() => rm(root, { force: true, recursive: true }));
    const credentials = new CredentialFileStore(join(root, "credentials.json"));
    const file = join(root, "models.json");
    const settings = new ModelSettings(file, credentials, {
      inspectClaude: () => Promise.resolve(status),
    });
    const state = await settings.describe();
    const provider = state.providers.find((item) => item.id === "claude-code");
    assert.deepEqual(provider, {
      available: status.state === "meets-minimum",
      billing: "cli",
      id: "claude-code",
      name: "Claude Code",
      reason: installationMessage(status),
    });
    const models = state.models.filter(
      (item) => item.provider === "claude-code"
    );
    assert.deepEqual(
      models.map((item) => item.id),
      ["opus", "sonnet", "haiku"]
    );
    for (const model of models) {
      assert.equal(
        model.price,
        undefined,
        "zero placeholders must not be advertised as free"
      );
      assert.equal(model.image, true);
      assert.equal(model.recommended, true);
      assert.deepEqual(model.thinking, [
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
      ]);
      for (const unsupported of ["off", "minimal"]) {
        assert.throws(() =>
          settings.validate({
            tutor: {
              id: model.id,
              provider: model.provider,
              thinking: unsupported,
            },
          })
        );
      }
    }
    const tutor = { id: "sonnet", provider: "claude-code", thinking: "low" };
    const checker = { ...tutor, id: "haiku" };
    const reading = { ...tutor, id: "opus" };
    await settings.save({ checker, reading, tutor });
    const saved = await readFile(file, "utf8");
    t.mock.method(credentials, "read", () =>
      assert.fail("CLI resolution must not read app credentials")
    );
    if (status.state !== "meets-minimum") {
      await assert.rejects(settings.resolve(), {
        message: installationRunError(status),
      });
      await assert.rejects(
        settings.resolveOverride({ id: "sonnet", provider: "claude-code" }),
        { message: installationRunError(status) }
      );
      return;
    }
    const resolved = await settings.resolve();
    assert.equal(resolved.tutor.model.id, "sonnet");
    assert.equal(resolved.checker.model.id, "haiku");
    assert.equal(resolved.reading.model.id, "opus");
    assert.equal(resolved.tutor.thinking, "low");
    const override = await settings.resolveOverride({
      id: "sonnet",
      provider: "claude-code",
    });
    assert.equal(override.tutor.model.provider, "claude-code");
    assert.equal(override.tutor.model.id, "sonnet");
    assert.equal(override.tutor.thinking, "medium");
    assert.equal(override.tutor, override.checker);
    assert.equal(override.tutor, override.reading);
    assert.equal(
      await readFile(file, "utf8"),
      saved,
      "headless override must not save app-wide choices"
    );
  });
}
test("Settings LOAD requests a fresh inspection; saves and task resolutions use the shared cache", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "claude-settings-fresh-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const fresh: (boolean | undefined)[] = [];
  const settings = new ModelSettings(
    join(root, "models.json"),
    new CredentialFileStore(join(root, "credentials.json")),
    {
      inspectClaude: (options) => {
        fresh.push(options?.fresh);
        return Promise.resolve({
          minimumVersion: "2.1.259",
          state: "meets-minimum",
          version: "2.1.322",
        });
      },
    }
  );
  await settings.describe();
  const tutor = { id: "sonnet", provider: "claude-code", thinking: "low" };
  await settings.save({
    checker: { ...tutor, id: "haiku" },
    reading: { ...tutor, id: "opus" },
    tutor,
  });
  await settings.resolve();
  await settings.describe();
  assert.deepEqual(fresh, [true, false, undefined, undefined, undefined, true]);
});

test("Claude Code errors retain CLI text and non-retryable setup/plan failures", () => {
  for (const errorMessage of [
    "claude CLI not found",
    "not signed in",
    "Claude Code was not found. Install it in Terminal, then retry the reply.",
    "You've hit your limit · resets 5pm (Europe/Stockholm)",
  ]) {
    const response = {
      ...fauxAssistantMessage(""),
      errorMessage,
      provider: "claude-code",
      stopReason: "error" as const,
    };
    assert.equal(isRetryableAssistantError(response), false);
    assert.equal(
      providerErrorMessage(response),
      errorMessage.startsWith("Claude Code")
        ? errorMessage
        : `Claude Code: ${errorMessage}`
    );
  }
});
