import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  CredentialFileStore,
  faux,
  ModelSettings,
} from "@learning-harness/models";
import { createServer } from "../src/app.ts";
import { headers, promptsDirectory, startSessions, token } from "./support.ts";

test("authenticated model settings API validates whole choices and never returns key bytes", async (t) => {
  await mkdir(".scratch/tmp", { recursive: true });
  const directory = await mkdtemp(".scratch/tmp/models-api-");
  t.after(() => rm(directory, { force: true, recursive: true }));
  const labs = join(directory, "labs");
  await mkdir(labs);
  const catalogRequests: string[] = [];
  const modelSettings = new ModelSettings(
    join(directory, "models.json"),
    new CredentialFileStore(join(directory, "credentials.json")),
    {
      catalog: {
        fetch: (input) => {
          const provider = new URL(String(input)).pathname.split("/").at(-1);
          if (!provider) {
            throw new Error("Missing catalog provider");
          }
          catalogRequests.push(provider);
          return Promise.resolve(
            provider === "mistral"
              ? Response.json([
                  {
                    api: "mistral-conversations",
                    contextWindow: 8192,
                    cost: { cacheRead: 0, cacheWrite: 0, input: 1, output: 2 },
                    id: "synthetic-new-id",
                    input: ["text"],
                    maxTokens: 1024,
                    name: "Synthetic chat model",
                    provider,
                    reasoning: false,
                  },
                ])
              : new Response(null, { status: 503 })
          );
        },
      },
      inspectClaude: () =>
        Promise.resolve({
          minimumVersion: "2.1.259",
          state: "not-found",
          version: null,
        }),
    }
  );
  const sessions = await startSessions({
    labsDirectory: labs,
    modelSettings,
    models: faux([]).runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const url = "/v1/settings/models";
  assert.equal((await app.inject({ url })).statusCode, 401);
  const initial = await app.inject({ headers, url });
  assert.equal(initial.statusCode, 200, initial.body);
  assert.equal(initial.json().choices.tutor.id, "gpt-6-luna");
  const refresh = (payload: object, authenticated = true) =>
    app.inject({
      ...(authenticated ? { headers } : {}),
      method: "POST",
      payload,
      url: `${url}/refresh`,
    });
  assert.equal((await refresh({ force: true }, false)).statusCode, 401);
  assert.equal((await refresh({})).statusCode, 400);
  assert.deepEqual(catalogRequests, []);
  const checked = await refresh({ force: false });
  assert.equal(checked.statusCode, 200, checked.body);
  assert.deepEqual(checked.json().providers, [
    { added: 0, provider: "openai", status: "failed" },
    { added: 1, provider: "mistral", status: "updated" },
  ]);
  const reread = (await app.inject({ headers, url })).json();
  assert.deepEqual(reread.choices, initial.json().choices);
  assert.deepEqual(
    reread.models.find(
      (model: { id: string }) => model.id === "synthetic-new-id"
    ),
    {
      defaultThinking: "off",
      id: "synthetic-new-id",
      image: false,
      name: "Synthetic chat model",
      price: { input: 1, output: 2 },
      provider: "mistral",
      recommended: false,
      thinking: ["off"],
    }
  );
  assert.deepEqual(catalogRequests, ["openai", "mistral"]);
  assert.equal(
    (await refresh({ force: false })).json().providers[1].status,
    "fresh"
  );
  assert.equal(
    (await refresh({ force: true })).json().providers[1].status,
    "unchanged"
  );
  const secret = "synthetic-API-private-key";
  const keyResult = await app.inject({
    headers,
    method: "PUT",
    payload: { key: secret },
    url: `${url}/mistral-key`,
  });
  assert.equal(keyResult.statusCode, 200, keyResult.body);
  assert.equal(keyResult.body.includes(secret), false);
  assert.equal(
    keyResult.json().providers.find((p: { id: string }) => p.id === "mistral")
      .available,
    true
  );
  const { choices } = initial.json();
  const invalid = await app.inject({
    headers,
    method: "PUT",
    payload: { tutor: { ...choices.tutor, thinking: "unsupported" } },
    url,
  });
  assert.equal(invalid.statusCode, 400, invalid.body);
  const saved = await app.inject({
    headers,
    method: "PUT",
    payload: choices,
    url,
  });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.equal(
    (await readFile(join(directory, "models.json"), "utf8")).includes(secret),
    false
  );
  await writeFile(join(directory, "models.json"), "bad JSON");
  const broken = await app.inject({ headers, url });
  assert.equal(broken.statusCode, 200);
  assert.ok(broken.json().problem);
  assert.equal(
    (await app.inject({ headers, method: "PUT", payload: choices, url }))
      .statusCode,
    200
  );
  const removed = await app.inject({
    headers,
    method: "DELETE",
    url: `${url}/mistral-key`,
  });
  assert.equal(removed.statusCode, 200, removed.body);
  assert.equal(
    removed.json().providers.find((p: { id: string }) => p.id === "mistral")
      .available,
    false
  );
  assert.equal(removed.body.includes(secret), false);
  assert.equal(
    (
      await app.inject({
        headers,
        method: "PUT",
        payload: { key: " " },
        url: `${url}/mistral-key`,
      })
    ).statusCode,
    400
  );
});
