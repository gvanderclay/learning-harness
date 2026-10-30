import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { SpikeCredentialStore, scratchRoot } from "../src/credentials.ts";
import { configuredRuntime, createSpikeModels } from "../src/providers.ts";

const OUTSIDE = /under this repo/u;
const SYMLINK = /resolve under/u;
const PROVIDER = /LH_PROVIDER/u;
const UNKNOWN_MODEL = /unknown model/u;
const LOGIN = /just spike-login/u;
const NO_CREDENTIALS = /no credentials/u;

async function fixture() {
  await mkdir(join(scratchRoot, "tmp"), { recursive: true });
  const dir = await mkdtemp(join(scratchRoot, "tmp/providers-"));
  return { dir, store: new SpikeCredentialStore(join(dir, "auth.json")) };
}

test("spike store persists private credentials and stable device id; serializes stores", async () => {
  const { dir, store } = await fixture();
  try {
    const second = new SpikeCredentialStore(store.path);
    assert.equal(await store.deviceId(), await second.deviceId());
    await Promise.all(
      Array.from({ length: 5 }, () =>
        second.modify("count", async (old) => {
          const n = old?.type === "api_key" ? Number(old.key) : 0;
          await new Promise((resolve) => setTimeout(resolve, 5));
          return { key: String(n + 1), type: "api_key" };
        })
      )
    );
    assert.deepEqual(await store.read("count"), { key: "5", type: "api_key" });
    assert.deepEqual(await store.list(), [
      { providerId: "count", type: "api_key" },
    ]);
    // biome-ignore lint/suspicious/noBitwiseOperators: isolate Unix permission bits.
    assert.equal((await stat(store.path)).mode & 0o777, 0o600);
    await store.modify("count", async () => undefined);
    assert.deepEqual(await second.read("count"), { key: "5", type: "api_key" });
    await store.delete("count");
    assert.equal(await second.read("count"), undefined);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("credential paths outside .scratch and symlink escapes are refused", async () => {
  assert.throws(
    () => new SpikeCredentialStore("/not-allowed/auth.json"),
    OUTSIDE
  );
  const { dir, store } = await fixture();
  try {
    // Harmless destination: never create or probe Pi's credential path.
    await symlink("/dev/null", store.path);
    await assert.rejects(store.read("openai"), { code: "ELOOP" });
    await symlink("/dev", join(dir, "outside"));
    await assert.rejects(
      new SpikeCredentialStore(join(dir, "outside/auth.json")).read("openai"),
      SYMLINK
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("real OpenAI OAuth refresh is locked and persisted through spike store (mock token endpoint)", async () => {
  const { dir, store } = await fixture();
  const originalFetch = globalThis.fetch;
  let refreshes = 0;
  try {
    await store.modify("openai", async () => ({
      access: "expired-test",
      clientId: "test-client",
      expires: 0,
      refresh: "old-test",
      type: "oauth",
    }));
    globalThis.fetch = async (input, init) => {
      assert.equal(
        String(input),
        "https://auth.openai.com/api/accounts/oauth/token"
      );
      const body = init?.body as URLSearchParams;
      assert.equal(body.get("grant_type"), "refresh_token");
      assert.equal(body.get("client_id"), "test-client");
      refreshes += 1;
      await new Promise((resolve) => setTimeout(resolve, 25));
      return Response.json({
        access_token: "new-test",
        expires_in: 3600,
        refresh_token: "rotated-test",
        scope: "chatgpt.tokens.use.direct",
      });
    };
    const first = createSpikeModels(store);
    const second = createSpikeModels(new SpikeCredentialStore(store.path));
    const results = await Promise.all([
      first.getAuth("openai"),
      second.getAuth("openai"),
    ]);
    assert.equal(refreshes, 1);
    assert.ok(results.every((result) => result?.auth.apiKey === "new-test"));
    const stored = await new SpikeCredentialStore(store.path).read("openai");
    assert.equal(stored?.type === "oauth" && stored.refresh, "rotated-test");
    assert.equal(stored?.type === "oauth" && stored.access, "new-test");
    assert.ok((await readFile(store.path, "utf8")).includes("rotated-test"));
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dir, { force: true, recursive: true });
  }
});

test("ChatGPT login persists only to the injected store (mock token endpoint, real loopback OAuth)", async (t) => {
  const { dir, store } = await fixture();
  const originalFetch = globalThis.fetch;
  let callback: Promise<Response> | undefined;
  try {
    globalThis.fetch = (input, init) => {
      assert.equal(
        String(input),
        "https://auth.openai.com/api/accounts/oauth/token"
      );
      const body = init?.body as URLSearchParams;
      assert.equal(body.get("grant_type"), "authorization_code");
      assert.equal(body.get("client_id"), "mock-client");
      assert.ok(body.get("code_verifier"));
      return Promise.resolve(
        Response.json({
          access_token: "login-access-test",
          expires_in: 3600,
          id_token: "id-test",
          refresh_token: "login-refresh-test",
          scope: "chatgpt.tokens.use.direct",
        })
      );
    };
    const deviceId = await store.deviceId();
    const models = createSpikeModels(store);
    await models.login(
      "openai",
      "oauth",
      {
        notify: (event) => {
          if (event.type !== "auth_url") {
            return;
          }
          const url = new URL(event.url);
          assert.equal(
            url.searchParams.get("ext_agent_host_id"),
            `urn:uuid:${deviceId}`
          );
          assert.equal(
            url.searchParams.get("agent_name_hint"),
            "Learning Harness Spike"
          );
          const redirect = new URL(
            url.searchParams.get("redirect_uri") as string
          );
          redirect.search = new URLSearchParams({
            client_id: "mock-client",
            code: "test-code",
            state: url.searchParams.get("state") as string,
          }).toString();
          callback = originalFetch(redirect);
        },
        prompt: (prompt) =>
          new Promise((_resolve, reject) => {
            prompt.signal?.addEventListener(
              "abort",
              () => reject(new Error("prompt closed")),
              { once: true }
            );
          }),
        signal: AbortSignal.timeout(5000),
      },
      { agentName: "Learning Harness Spike", getDeviceId: () => deviceId }
    );
    assert.equal((await callback)?.status, 200);
    const credential = await new SpikeCredentialStore(store.path).read(
      "openai"
    );
    assert.equal(
      credential?.type === "oauth" && credential.access,
      "login-access-test"
    );
    assert.equal(
      credential?.type === "oauth" && credential.refresh,
      "login-refresh-test"
    );
  } catch (error) {
    // pi-ai turns EADDRINUSE into this descriptive Error without retaining code.
    if (
      error instanceof Error &&
      (("code" in error && error.code === "EADDRINUSE") ||
        error.message.startsWith("Port 1455 is in use,"))
    ) {
      t.skip(
        "ChatGPT loopback port 1455 is in use; another login may be running"
      );
      return;
    }
    throw error;
  } finally {
    globalThis.fetch = originalFetch;
    await rm(dir, { force: true, recursive: true });
  }
});

test("OpenCode Go resolves OPENCODE_API_KEY through provider auth without persisting it", async () => {
  const { dir, store } = await fixture();
  try {
    const models = createSpikeModels(store, {
      OPENAI_API_KEY: "x",
      OPENCODE_API_KEY: "  k  ",
    });
    const auth = await models.getAuth("opencode-go");
    assert.equal(auth?.auth.apiKey, "k");
    assert.equal(auth?.source, "OPENCODE_API_KEY");
    assert.equal(await models.getAuth("openai"), undefined);
    assert.equal(await store.read("opencode-go"), undefined);
    assert.ok(models.getModel("opencode-go", "gpt-6-luna"));
    assert.ok(models.getModel("openai", "gpt-6-luna"));
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("losing spike OAuth never falls back to OPENAI_API_KEY", async () => {
  const { dir, store } = await fixture();
  try {
    const models = createSpikeModels(store, { OPENAI_API_KEY: "x" });
    assert.equal(await models.getAuth("openai"), undefined);
    await store.modify("openai", async () => ({
      access: "test-access",
      clientId: "test-client",
      expires: Date.now() + 3_600_000,
      refresh: "test-refresh",
      type: "oauth",
    }));
    assert.equal((await models.getAuth("openai"))?.source, "OAuth");
    await store.delete("openai");
    assert.equal(await models.getAuth("openai"), undefined);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("configured runtime and factory use only their injected env, including the credential path", async () => {
  const { dir, store } = await fixture();
  const originalPath = process.env.LH_SPIKE_AUTH_FILE;
  const originalKey = process.env.OPENCODE_API_KEY;
  try {
    process.env.LH_SPIKE_AUTH_FILE = "/not-allowed/ambient-auth.json";
    process.env.OPENCODE_API_KEY = "ambient-must-not-be-used";
    const env = {
      LH_PROVIDER: "opencode-go",
      LH_SPIKE_AUTH_FILE: store.path,
      OPENCODE_API_KEY: "k",
    };
    const runtime = await configuredRuntime(env);
    assert.ok(runtime);
    assert.equal(
      (await runtime.models.getAuth("opencode-go"))?.auth.apiKey,
      "k"
    );
    assert.equal(
      (await createSpikeModels(undefined, env).getAuth("opencode-go"))?.auth
        .apiKey,
      "k"
    );
    assert.equal(
      await createSpikeModels(store, {}).getAuth("opencode-go"),
      undefined
    );
    // No explicit path must use the repo's default, not the ambient path above.
    await assert.rejects(
      configuredRuntime({ LH_PROVIDER: "opencode-go" }),
      NO_CREDENTIALS
    );
  } finally {
    if (originalPath === undefined) {
      delete process.env.LH_SPIKE_AUTH_FILE;
    } else {
      process.env.LH_SPIKE_AUTH_FILE = originalPath;
    }
    if (originalKey === undefined) {
      delete process.env.OPENCODE_API_KEY;
    } else {
      process.env.OPENCODE_API_KEY = originalKey;
    }
    await rm(dir, { force: true, recursive: true });
  }
});

test("configuration rejects unsupported providers/models and requires spike OAuth for openai", async () => {
  assert.equal(await configuredRuntime({}), undefined);
  await assert.rejects(
    configuredRuntime({ LH_PROVIDER: "anthropic" }),
    PROVIDER
  );
  await assert.rejects(
    configuredRuntime({ LH_MODEL: "not-a-model", LH_PROVIDER: "opencode-go" }),
    UNKNOWN_MODEL
  );
  const { dir, store } = await fixture();
  try {
    await assert.rejects(
      configuredRuntime({
        LH_PROVIDER: "openai",
        LH_SPIKE_AUTH_FILE: store.path,
      }),
      LOGIN
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});
