import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { getBuiltinModelDataGeneratedAt } from "@earendil-works/pi-ai/providers/all";
import type { CatalogProvider } from "./catalog-metadata.ts";
import { appModels, CredentialFileStore, ModelSettings } from "./index.ts";

const HOUR = 60 * 60 * 1000;
const modified = "Tue, 17 Nov 2026 12:00:00 GMT";
const secret = "fixture-mistral-key";
const imageProblem = /image/u;

function row(provider: CatalogProvider, id = `fixture-${provider}`) {
  return {
    api: provider === "mistral" ? "mistral-conversations" : "openai-responses",
    contextWindow: 32_000,
    cost: { cacheRead: 0, cacheWrite: 0.5, input: 1, output: 2 },
    id,
    input: ["text", "image"],
    maxTokens: 4096,
    name: "Fixture Chat",
    provider,
    reasoning: true,
    thinkingLevelMap: { high: "high", medium: null, xhigh: null },
  };
}

function shard(
  models: unknown,
  headers = { etag: '"v1"', "last-modified": modified }
) {
  return Response.json({ models }, { headers });
}

async function fixture(t: TestContext) {
  await mkdir(".scratch/tmp", { recursive: true });
  const root = await mkdtemp(".scratch/tmp/model-catalog-");
  t.after(() => rm(root, { force: true, recursive: true }));
  const choices = join(root, "models.json");
  const credentials = new CredentialFileStore(join(root, "credentials.json"));
  const requests: Request[] = [];
  let clock = Date.parse(modified) + HOUR;
  const fetch = async (
    url: Parameters<typeof globalThis.fetch>[0],
    init?: RequestInit
  ) => {
    const request = new Request(url, init);
    requests.push(request);
    const id = new URL(request.url).pathname.split("/").at(-1);
    assert.ok(id === "openai" || id === "mistral");
    return await fixtureState.reply(id, request);
  };
  const open = () =>
    new ModelSettings(choices, credentials, {
      catalog: { fetch, now: () => clock },
      inspectClaude: () =>
        Promise.resolve({
          minimumVersion: "2.1.259",
          state: "not-found",
          version: null,
        }),
    });
  const fixtureState = {
    cache: (id: CatalogProvider) => `${choices}.catalog.${id}.json`,
    choices,
    credentials,
    open,
    reply: (
      id: CatalogProvider,
      _request: Request
    ): Response | Promise<Response> => shard([row(id)]),
    requests,
    tick: (ms: number) => {
      clock += ms;
    },
  };
  return fixtureState;
}

test("bundled catalog loads offline; refresh is per-provider stale after four hours and supports force and 304", async (t) => {
  const f = await fixture(t);
  const settings = f.open();
  const initial = await settings.describe();
  assert.equal(f.requests.length, 0);
  assert.ok(initial.models.some(({ id }) => id === "gpt-6.2-astra"));
  assert.ok(initial.models.some(({ id }) => id === "gpt-6.2-sol"));
  assert.ok(initial.models.some(({ id }) => id === "sonnet"));
  assert.deepEqual((await settings.refreshCatalog(false)).providers, [
    { added: 1, provider: "openai", status: "updated" },
    { added: 1, provider: "mistral", status: "updated" },
  ]);
  for (const [index, id] of ["openai", "mistral"].entries()) {
    const request = f.requests[index];
    assert.ok(request);
    assert.equal(
      request.url,
      `https://pi.dev/api/models/providers/${id}?types=chat%2Cimage%2Cclassifier`
    );
    assert.equal(request.method, "GET");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.deepEqual([...request.headers], [["accept", "application/json"]]);
  }
  f.tick(4 * HOUR - 1);
  assert.deepEqual(
    (await settings.refreshCatalog(false)).providers.map(
      ({ status }) => status
    ),
    ["fresh", "fresh"]
  );
  assert.equal(f.requests.length, 2);
  f.tick(1);
  f.reply = () =>
    new Response(null, { headers: { etag: '"v1-checked"' }, status: 304 });
  assert.deepEqual(
    (await settings.refreshCatalog(false)).providers.map(
      ({ status }) => status
    ),
    ["unchanged", "unchanged"]
  );
  assert.equal(f.requests.length, 4);
  assert.ok(
    f.requests
      .slice(2)
      .every((request) => request.headers.get("if-none-match") === '"v1"')
  );
  assert.deepEqual(
    (await f.open().refreshCatalog(false)).providers.map(
      ({ status }) => status
    ),
    ["fresh", "fresh"]
  );
  assert.equal(f.requests.length, 4);
  assert.deepEqual(
    (await settings.refreshCatalog(true)).providers.map(({ status }) => status),
    ["unchanged", "unchanged"]
  );
  assert.equal(f.requests.length, 6);
  assert.ok(
    f.requests
      .slice(4)
      .every(
        (request) => request.headers.get("if-none-match") === '"v1-checked"'
      )
  );
  assert.equal(
    (await settings.describe()).models.length,
    initial.models.length + 2
  );
});

test("remote metadata is sanitized and used to validate and resolve saved choices across a cold restart", async (t) => {
  const f = await fixture(t);
  const settings = f.open();
  const initial = await settings.setMistralKey(secret);
  await f.credentials.modify("openai", () =>
    Promise.resolve({
      access: "fixture-oauth-access",
      expires: 0,
      refresh: "fixture-oauth-refresh",
      type: "oauth",
    })
  );
  const unwanted = "https://catalog-controlled.invalid";
  f.reply = (id) =>
    shard([
      {
        ...row(id),
        baseUrl: unwanted,
        compat: {
          supportsMidConvoSystemMessages: true,
          unknownRouter: unwanted,
        },
        headers: { authorization: "should-not-persist", host: unwanted },
        samplingParams: { endpoint: unwanted, model: "overridden" },
      },
      { ...row(id, "unsupported-image"), type: "image" },
      { ...row(id, "unsupported-api"), api: "openai-completions" },
      { ...row(id, "unsupported-provider"), provider: "opencode-go" },
      ...(id === "mistral"
        ? [{ ...row(id, "fixture-text-only"), input: ["text"] }]
        : []),
    ]);
  assert.deepEqual(
    (await settings.refreshCatalog(true)).providers.map(({ added }) => added),
    [1, 2]
  );
  assert.ok(
    f.requests.every((request) =>
      [...request.headers].every(([header]) => header === "accept")
    )
  );
  assert.equal((await f.credentials.read("openai"))?.type, "oauth");
  assert.deepEqual(await f.credentials.read("mistral"), {
    key: secret,
    type: "api_key",
  });
  const after = await settings.describe();
  assert.deepEqual(after.choices, initial.choices);
  assert.deepEqual(
    after.models.filter(({ recommended }) => recommended).map(({ id }) => id),
    initial.models.filter(({ recommended }) => recommended).map(({ id }) => id)
  );
  assert.equal(
    after.models.some(({ id }) => id.startsWith("unsupported-")),
    false
  );
  const candidate = after.models.find(({ id }) => id === "fixture-mistral");
  assert.ok(candidate);
  assert.equal(candidate.recommended, false);
  assert.equal(candidate.image, true);
  assert.deepEqual(candidate.price, { input: 1, output: 2 });
  const reading = {
    id: candidate.id,
    provider: candidate.provider,
    thinking: candidate.defaultThinking,
  };
  await assert.rejects(
    settings.save({
      ...after.choices,
      reading: { ...reading, id: "fixture-text-only" },
    }),
    imageProblem
  );
  await settings.save({ reading, tutor: reading });
  const savedText = await readFile(f.choices, "utf8");
  assert.equal(JSON.parse(savedText).reading.id, candidate.id);
  await Promise.all(
    (["openai", "mistral"] as const).map(async (provider) => {
      const cache = await readFile(f.cache(provider), "utf8");
      assert.ok(
        !(cache.includes(unwanted) || cache.includes("should-not-persist"))
      );
      assert.ok(!(cache.includes("fixture-oauth") || cache.includes(secret)));
      // biome-ignore lint/suspicious/noBitwiseOperators: isolate POSIX permission bits.
      assert.equal((await stat(f.cache(provider))).mode & 0o777, 0o600);
    })
  );
  const restarted = f.open();
  const runtime = await restarted.resolve();
  assert.equal(f.requests.length, 2);
  assert.equal(runtime.tutor.model.id, candidate.id);
  assert.equal(runtime.tutor.model.baseUrl, "https://api.mistral.ai");
  assert.deepEqual(runtime.tutor.model.compat, {
    supportsMidConvoSystemMessages: true,
  });
  assert.equal(runtime.tutor.model.headers, undefined);
  assert.equal(runtime.tutor.model.samplingParams, undefined);
  assert.equal(runtime.reading.model.id, candidate.id);
  assert.equal(runtime.checker, runtime.tutor);
  assert.equal(
    (await restarted.resolveOverride(reading)).tutor.model.id,
    candidate.id
  );
});

test("bad shards retain unequal provider state, including a saved model omitted by a later usable catalog", async (t) => {
  const f = await fixture(t);
  const settings = f.open();
  const initial = await settings.describe();
  await settings.refreshCatalog(false);
  const previous = await readFile(f.cache("mistral"), "utf8");
  const picked = {
    id: "fixture-mistral",
    provider: "mistral",
    thinking: "high",
  };
  await settings.save({ reading: picked, tutor: initial.choices.tutor });
  f.tick(4 * HOUR);
  f.reply = (id) =>
    id === "openai"
      ? shard([row(id, "next-openai")])
      : shard([row(id), { ...row(id, "bad-model"), maxTokens: "unknown" }]);
  assert.deepEqual((await settings.refreshCatalog(false)).providers, [
    { added: 1, provider: "openai", status: "updated" },
    { added: 0, provider: "mistral", status: "failed" },
  ]);
  assert.equal(await readFile(f.cache("mistral"), "utf8"), previous);
  const confirmed = await settings.describe();
  f.reply = () => new Response(null, { status: 502 });
  assert.deepEqual(
    (await settings.refreshCatalog(false)).providers.map(
      ({ status }) => status
    ),
    ["fresh", "failed"]
  );
  assert.deepEqual(await settings.describe(), confirmed);

  f.reply = (id) =>
    id === "mistral"
      ? shard([{ ...row(id), input: ["text"] }])
      : new Response(null, { status: 304 });
  assert.deepEqual(
    (await settings.refreshCatalog(true)).providers.map(({ status }) => status),
    ["unchanged", "failed"]
  );
  assert.deepEqual(await settings.describe(), confirmed);
  f.reply = (id) =>
    id === "mistral"
      ? shard([row(id, "another-mistral")])
      : new Response(null, { status: 304 });
  assert.deepEqual(
    (await settings.refreshCatalog(true)).providers.map(({ added }) => added),
    [0, 1]
  );
  const restarted = await f.open().describe();
  assert.deepEqual(restarted.choices.reading, picked);
  assert.ok(restarted.models.some(({ id }) => id === picked.id));
  await writeFile(f.cache("openai"), "not a cache");
  const fallback = await f.open().describe();
  assert.equal(
    fallback.models.some(({ id }) => id === "next-openai"),
    false
  );
  assert.ok(fallback.models.some(({ id }) => id === "gpt-6.2-sol"));
});

test("overlapping stale and forced requests share provider fetches without skipping a forced provider", async (t) => {
  const f = await fixture(t);
  const settings = f.open();
  f.reply = (id) =>
    id === "openai" ? shard([row(id)]) : new Response(null, { status: 503 });
  await settings.refreshCatalog(false);
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  t.after(() => finish.resolve());
  f.reply = async (id) => {
    if (id === "mistral") {
      entered.resolve();
      await finish.promise;
    }
    return shard([row(id)]);
  };
  const stale = settings.refreshCatalog(false);
  await entered.promise;
  const forced = settings.refreshCatalog(true);
  const alsoForced = settings.refreshCatalog(true);
  finish.resolve();
  assert.deepEqual(
    (await stale).providers.map(({ status }) => status),
    ["fresh", "updated"]
  );
  assert.deepEqual(
    (await forced).providers.map(({ status }) => status),
    ["unchanged", "updated"]
  );
  assert.deepEqual(await alsoForced, await forced);
  assert.equal(f.requests.length, 4);
});

test("newer metadata replaces the bundled ID once; older metadata does not shadow the bundle", async (t) => {
  const f = await fixture(t);
  const installedAt = getBuiltinModelDataGeneratedAt();
  assert.ok(installedAt, "pi-ai 1.5.2 ships a catalog generation date");
  const settings = f.open();
  const initial = await settings.describe();
  const { id } = initial.choices.tutor;
  const bundled = appModels(f.credentials).getModel("openai", id);
  assert.ok(bundled);
  const newerName = "Newer fixture metadata";
  f.reply = (provider) =>
    shard(
      provider === "openai"
        ? [{ ...bundled, name: newerName }]
        : [row(provider)],
      { etag: "", "last-modified": new Date(installedAt - HOUR).toUTCString() }
    );
  assert.equal(
    (await settings.refreshCatalog(false)).providers[0]?.status,
    "unchanged"
  );
  assert.equal(
    (await settings.describe()).models.find((model) => model.id === id)?.name,
    bundled.name
  );
  f.reply = (provider) =>
    shard(
      provider === "openai"
        ? [{ ...bundled, name: newerName }]
        : [row(provider)],
      { etag: "", "last-modified": new Date(installedAt + HOUR).toUTCString() }
    );
  assert.deepEqual((await settings.refreshCatalog(true)).providers[0], {
    added: 0,
    provider: "openai",
    status: "updated",
  });
  const updated = (await f.open().describe()).models.filter(
    (model) => model.id === id
  );
  assert.equal(updated.length, 1);
  assert.equal(updated[0]?.name, newerName);
});

test("regressed catalog data and unconditional 304 cannot displace valid metadata", async (t) => {
  const f = await fixture(t);
  const settings = f.open();
  f.reply = () => new Response(null, { status: 304 });
  assert.deepEqual(
    (await settings.refreshCatalog(false)).providers.map(
      ({ status }) => status
    ),
    ["failed", "failed"]
  );
  f.reply = (id) => shard([row(id)], { etag: "", "last-modified": modified });
  assert.deepEqual(
    (await settings.refreshCatalog(false)).providers.map(
      ({ status }) => status
    ),
    ["updated", "updated"]
  );
  f.reply = (id) =>
    shard([row(id, "older-model")], {
      etag: '"older"',
      "last-modified": "Mon, 16 Nov 2026 12:00:00 GMT",
    });
  assert.deepEqual(
    (await settings.refreshCatalog(true)).providers.map(({ status }) => status),
    ["failed", "failed"]
  );
  assert.ok(
    f.requests
      .slice(4)
      .every((request) => request.headers.get("if-modified-since") === modified)
  );
  assert.equal(
    (await settings.describe()).models.some(({ id }) => id === "older-model"),
    false
  );
});
