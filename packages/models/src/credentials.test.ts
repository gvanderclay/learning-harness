import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, stat, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { CredentialFileStore } from "./credentials.ts";

import { chatgpt, chatgptModels } from "./index.ts";

const scratchRoot = resolve(".scratch");
const SYMLINK = /symlink/u;
const LOGIN = /just login/u;

async function fixture() {
  await mkdir(join(scratchRoot, "tmp"), { recursive: true });
  const dir = await mkdtemp(join(scratchRoot, "tmp/providers-"));
  return { dir, store: new CredentialFileStore(join(dir, "auth.json")) };
}

test("spike store persists private credentials and stable device id; serializes stores", async () => {
  const { dir, store } = await fixture();
  try {
    const second = new CredentialFileStore(store.path);
    assert.equal(await store.deviceId(), await second.deviceId());
    await Promise.all(
      Array.from({ length: 5 }, () =>
        second.modify("count", async (old) => {
          const n = old?.type === "api_key" ? Number(old.key) : 0;
          await new Promise((done) => setTimeout(done, 5));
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

test("separate processes serialize concurrent credential increments", async () => {
  const { dir, store } = await fixture();
  const children = Array.from({ length: 2 }, () =>
    fork(
      new URL("../scripts/credential-counter.ts", import.meta.url),
      [store.path],
      {
        execArgv: [],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      }
    )
  );
  try {
    const exits = children.map((child) => once(child, "exit"));
    await Promise.all(
      children.map((child, index) =>
        Promise.race([
          once(child, "message"),
          exits[index]?.then(() => {
            throw new Error("counter child exited before ready");
          }),
        ])
      )
    );
    for (const child of children) {
      child.send("go");
    }
    const results = await Promise.all(exits);
    for (const [code, signal] of results) {
      assert.equal(code, 0);
      assert.equal(signal, null);
    }
    assert.deepEqual(await store.read("count"), { key: "20", type: "api_key" });
  } finally {
    for (const child of children) {
      child.kill();
    }
    await rm(dir, { force: true, recursive: true });
  }
});

test("modify persists replacement when callback aborts its signal", async () => {
  const { dir, store } = await fixture();
  try {
    const controller = new AbortController();
    const replacement = { key: "rotated", type: "api_key" } as const;
    await store.modify(
      "openai",
      () => {
        controller.abort();
        return Promise.resolve(replacement);
      },
      { signal: controller.signal }
    );
    assert.deepEqual(
      await new CredentialFileStore(store.path).read("openai"),
      replacement
    );
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test("credential symlink escapes are refused", async () => {
  const { dir, store } = await fixture();
  try {
    await symlink("/dev/null", store.path);
    await assert.rejects(store.read("openai"), { code: "ELOOP" });
    await symlink("/dev", join(dir, "outside"));
    await assert.rejects(
      new CredentialFileStore(join(dir, "outside/auth.json")).read("openai"),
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
      await new Promise((done) => setTimeout(done, 25));
      return Response.json({
        access_token: "new-test",
        expires_in: 3600,
        refresh_token: "rotated-test",
        scope: "chatgpt.tokens.use.direct",
      });
    };
    const first = chatgptModels(store);
    const second = chatgptModels(new CredentialFileStore(store.path));
    const results = await Promise.all([
      first.getAuth("openai"),
      second.getAuth("openai"),
    ]);
    assert.equal(refreshes, 1);
    assert.ok(results.every((result) => result?.auth.apiKey === "new-test"));
    const stored = await new CredentialFileStore(store.path).read("openai");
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
    const models = chatgptModels(store);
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
            "Learning Harness"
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
      { agentName: "Learning Harness", getDeviceId: () => deviceId }
    );
    assert.equal((await callback)?.status, 200);
    const credential = await new CredentialFileStore(store.path).read("openai");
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

test("ChatGPT requires OAuth and never falls back to ambient API keys", async () => {
  const { dir, store } = await fixture();
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "should-not-be-used";
  try {
    assert.equal(await chatgptModels(store).getAuth("openai"), undefined);
    await assert.rejects(
      chatgpt({ credentials: store, modelId: "gpt-6-luna" }),
      LOGIN
    );
    await store.modify("openai", async () => ({
      key: "must-not-use",
      type: "api_key",
    }));
    await assert.rejects(
      chatgpt({ credentials: store, modelId: "gpt-6-luna" }),
      LOGIN
    );
  } finally {
    if (original === undefined) {
      delete process.env.OPENAI_API_KEY;
    } else {
      process.env.OPENAI_API_KEY = original;
    }
    await rm(dir, { force: true, recursive: true });
  }
});
