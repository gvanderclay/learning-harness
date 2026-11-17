import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type Context, createModels } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { mistralProvider } from "@earendil-works/pi-ai/providers/mistral";
import { faux } from "@learning-harness/models";
import { memoryFolders } from "@learning-harness/sources";
import {
  promptsDirectory,
  savedText,
  send,
  startSessions,
} from "../packages/session/test/support.ts";
import { runLiveCommand } from "./live-app.ts";
import type { BackendConfig } from "./live-config.ts";

const layoutError = /LH_CONTEXT_LAYOUT.*event-anchored.*legacy/u;

async function fixture(t: TestContext) {
  const directory = await mkdtemp(
    join(import.meta.dirname, "../.scratch/tmp/live-layout-")
  );
  t.after(() => rm(directory, { force: true, recursive: true }));
  const labs = join(directory, "labs");
  await mkdir(labs);
  return { directory, labs };
}

// Exercise the real native command's config, substituting only offline executables.
async function appConfig(t: TestContext, value: string | undefined) {
  const f = await fixture(t);
  const environment = process.env;
  const { argv, exitCode } = process;
  const errors: string[] = [];
  const originalError = console.error;
  try {
    process.env = {
      ...environment,
      LH_ALLOWED_FOLDERS_FILE: join(f.directory, "folders.json"),
      LH_CREDENTIALS_FILE: join(f.directory, "unused-auth.json"),
      // Never admit the owner's real ~/.learningharness from a test.
      LH_LEARNING_DIR: join(f.directory, "learning"),
      LH_MODELS_FILE: join(f.directory, "models.json"),
    };
    if (value === undefined) {
      delete process.env.LH_CONTEXT_LAYOUT;
    } else {
      process.env.LH_CONTEXT_LAYOUT = value;
    }
    process.argv = [process.execPath, "live-app.ts", "--labs", f.labs];
    console.error = (message: string) => {
      errors.push(message);
    };
    await runLiveCommand({
      appArgs: [
        join(import.meta.dirname, "fixtures/live-app.ts"),
        join(f.directory, "app.json"),
      ],
      appCommand: process.execPath,
      backendModule: join(
        import.meta.dirname,
        "fixtures/live-drive-backend.ts"
      ),
    });
    const code = process.exitCode;
    const config =
      code === 0
        ? (JSON.parse(
            await readFile(join(f.directory, "child.json"), "utf8")
          ) as BackendConfig)
        : undefined;
    return { ...f, code, config, errors };
  } finally {
    process.env = environment;
    process.argv = argv;
    process.exitCode = exitCode;
    console.error = originalError;
  }
}

for (const value of [undefined, "", "legacy", "event-anchored"]) {
  test(`native launcher creates new sessions with layout for ${JSON.stringify(value)}`, async (t) => {
    const result = await appConfig(t, value);
    assert.equal(result.code, 0, result.errors.join("\n"));
    assert.ok(result.config);
    const expected = value === "legacy" ? undefined : "event-anchored";
    assert.equal(result.config.contextLayout, expected);
    const sessions = await startSessions({
      ...(result.config.contextLayout
        ? { contextLayout: result.config.contextLayout }
        : {}),
      labsDirectory: result.labs,
      models: faux([]).runtime,
      pdf: {
        modelDirectory: join(result.directory, "pdf-models"),
        storeDirectory: join(result.directory, "pdf-store"),
      },
      promptsDirectory,
      sources: { folders: memoryFolders(), protectedRoots: [] },
      web: null,
    });
    t.after(() => sessions.close());
    const session = await sessions.createLearning({
      createId: "new",
      mechanics: "choice",
    });
    const saved = JSON.parse(await savedText(result.labs, session.id));
    assert.deepEqual(
      saved.contextLayout,
      expected ? { kind: expected, version: 1 } : undefined
    );
  });
}

test("native launcher refuses unknown layout before starting its backend", async (t) => {
  const result = await appConfig(t, "bogus");
  assert.equal(result.code, 1);
  assert.match(result.errors.join("\n"), layoutError);
  await assert.rejects(readFile(join(result.directory, "child.json")), {
    code: "ENOENT",
  });
});

// Use installed provider conversion with a local fetch, never a provider request.
async function requestBytes(context: Context): Promise<string> {
  const models = createModels();
  models.setProvider(mistralProvider());
  const model = models.getModel("mistral", "mistral-small-latest");
  assert.ok(model);
  let bytes: string | undefined;
  const result = await models
    .streamSimple(model, context, {
      apiKey: "synthetic-offline-key",
      fetch: (_url, init) => {
        bytes = String(init?.body);
        return Promise.resolve(
          new Response(
            'data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}]}\n\ndata: [DONE]\n\n',
            { headers: { "content-type": "text/event-stream" } }
          )
        );
      },
      maxRetries: 0,
    })
    .result();
  assert.equal(result.stopReason, "stop", result.errorMessage);
  assert.ok(bytes);
  return bytes;
}

test("reopen under the native default preserves an unstamped file and its request bytes", async (t) => {
  const launched = await appConfig(t, undefined);
  assert.ok(launched.config);
  assert.equal(launched.config.contextLayout, "event-anchored");
  const requests: string[] = [];
  const reply = async (context: Context) => {
    requests.push(await requestBytes(context));
    // A failed reply is omitted from retries, leaving the identical saved learner context.
    return fauxAssistantMessage("", {
      errorMessage: "Offline fixture failure.",
      stopReason: "error",
    });
  };
  const options = {
    labsDirectory: launched.labs,
    models: faux([reply, reply]).runtime,
    pdf: {
      modelDirectory: join(launched.directory, "pdf-models"),
      storeDirectory: join(launched.directory, "pdf-store"),
    },
    promptsDirectory,
    sources: { folders: memoryFolders(), protectedRoots: [] },
    web: null,
  };
  // Deliberately omit the library option: callers without it must still be legacy.
  const legacy = await startSessions(options);
  t.after(() => legacy.close());
  const session = await legacy.createLearning({
    createId: "existing",
    mechanics: "choice",
  });
  assert.equal(session.view().record.contextLayout, "legacy");
  await send(session, "goal", {
    kind: "message",
    text: "Understand cache misses.",
  });
  assert.equal(requests.length, 1);
  const before = await savedText(launched.labs, session.id);
  assert.equal(JSON.parse(before).contextLayout, undefined);
  await legacy.close();

  const current = await startSessions({
    ...options,
    ...(launched.config.contextLayout
      ? { contextLayout: launched.config.contextLayout }
      : {}),
  });
  t.after(() => current.close());
  const opened = await current.open(session.id);
  assert.equal(opened.view().record.contextLayout, "legacy");
  assert.equal(await savedText(launched.labs, session.id), before);
  const replay = await current.createLearning({
    createId: "existing",
    mechanics: "choice",
  });
  assert.equal(replay.view().record.contextLayout, "legacy");
  assert.equal(await savedText(launched.labs, session.id), before);
  await send(opened, "retry", { kind: "continue" });
  assert.equal(requests.length, 2);
  assert.equal(requests[1], requests[0]);
  assert.equal(opened.view().record.contextLayout, "legacy");
});
