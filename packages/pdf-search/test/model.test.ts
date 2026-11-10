import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { acquireModel, MODEL, ModelConsentError } from "../src/model.ts";
import { LocalRuntime } from "../src/runtime.ts";

async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const directory = await mkdtemp(resolve(".scratch/tmp/model-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const bytes = Buffer.from("synthetic weights only");
  const artifact = {
    ...MODEL,
    estimatedBytes: bytes.length,
    maxBytes: 100,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
  let fetches = 0;
  const fetcher: typeof fetch = async (url, init) => {
    fetches += 1;
    assert.equal(String(url), MODEL.url);
    assert.equal(init?.redirect, "manual");
    assert.equal(init?.credentials, "omit");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    return new Response(bytes);
  };
  const protection = { home: directory, protectedRoots: [directory] };
  return {
    artifact,
    bytes,
    directory,
    fetcher,
    fetches: () => fetches,
    protection,
  };
}
test("missing/declined consent does no network; consent identifies pinned origin and local privacy", async (t) => {
  const f = await fixture(t);
  for (const consent of [undefined, async () => false]) {
    await assert.rejects(acquireModel({ ...f, consent }), ModelConsentError);
  }
  assert.equal(f.fetches(), 0);
  let prompts = 0;
  const path = await acquireModel({
    ...f,
    consent: async (info) => {
      prompts += 1;
      assert.equal(info.url, MODEL.url);
      assert.match(info.privacy, /stays local/u);
      return true;
    },
  });
  assert.equal(prompts, 1);
  assert.equal(f.fetches(), 1);
  assert.deepEqual(await readFile(path), f.bytes);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(f.directory)).mode & 0o777, 0o700);
  await acquireModel({
    ...f,
    consent: async () => assert.fail("cached verified model needs no prompt"),
  });
  assert.equal(f.fetches(), 1);
});
test("runtime cannot load unverified bytes; valid cached weights avoid fetch and consent", async (t) => {
  const f = await fixture(t);
  let loads = 0;
  const runtime = new LocalRuntime({
    acquire: (options) => acquireModel({ ...options, artifact: f.artifact }),
    fetcher: f.fetcher,
    load: async (path) => {
      assert.deepEqual(await readFile(path), f.bytes);
      loads += 1;
      return {
        calculateInputLength: () => 10,
        dispose: () => Promise.resolve(),
        embed: async () => [1],
      };
    },
    modelDirectory: f.directory,
    protection: f.protection,
  });
  t.after(() => runtime.dispose());
  await writeFile(join(f.directory, MODEL.filename), "bad");
  await assert.rejects(runtime.get(), ModelConsentError);
  await assert.rejects(
    runtime.get(async () => false),
    ModelConsentError
  );
  assert.equal(loads, 0);
  assert.equal(f.fetches(), 0);
  await writeFile(join(f.directory, MODEL.filename), f.bytes);
  await runtime.get(async () =>
    assert.fail("verified local weights need no consent")
  );
  assert.equal(loads, 1);
  assert.equal(f.fetches(), 0);
});
test("redirects are HTTPS-only and bounded; download deadline is passed to HTTP and streaming", async (t) => {
  const f = await fixture(t);
  let count = 0;
  const redirected = await acquireModel({
    ...f,
    consent: async () => true,
    fetcher: async (url, init) => {
      assert.equal(new Headers(init?.headers).has("authorization"), false);
      count += 1;
      if (count === 1) {
        return Response.redirect("https://cdn.example.test/weights", 302);
      }
      assert.equal(String(url), "https://cdn.example.test/weights");
      assert.ok(init?.signal);
      return new Response(f.bytes);
    },
  });
  assert.deepEqual(await readFile(redirected), f.bytes);
  await rm(redirected);
  count = 0;
  await assert.rejects(
    acquireModel({
      ...f,
      consent: async () => true,
      fetcher: async () => {
        count += 1;
        return Response.redirect("https://cdn.example.test/loop", 302);
      },
    }),
    /Too many/u
  );
  assert.equal(count, 6);
  const timeout = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    assert.equal(ms, 120_000);
    return timeout.signal;
  });
  await assert.rejects(
    acquireModel({
      ...f,
      consent: async () => true,
      fetcher: async (_url, init) => {
        timeout.abort(new DOMException("deadline", "TimeoutError"));
        init?.signal?.throwIfAborted();
        return new Response(f.bytes);
      },
    }),
    { name: "TimeoutError" }
  );
  assert.deepEqual(await readdir(f.directory), []);
});
test("verified reuse repairs existing private model-directory modes", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.directory, MODEL.filename), f.bytes);
  await chmod(f.directory, 0o755);
  await acquireModel({ ...f });
  assert.equal((await stat(f.directory)).mode & 0o777, 0o700);
});
test("bad cached hash never reused; replacement requires own consent", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.directory, MODEL.filename), "bad");
  await assert.rejects(acquireModel({ ...f }), ModelConsentError);
  assert.equal(f.fetches(), 0);
  await acquireModel({ ...f, consent: async () => true });
  assert.equal(f.fetches(), 1);
});
for (const mode of [
  "http",
  "partial",
  "oversize",
  "stream-oversize",
  "truncated",
  "hash",
  "abort",
  "redirect-http",
] as const) {
  test(`failed download cleans unique temp: ${mode}`, async (t) => {
    const f = await fixture(t);
    const controller = new AbortController();
    const fetcher: typeof fetch = async () => {
      if (mode === "http") {
        return new Response("", { status: 503 });
      }
      if (mode === "oversize") {
        return new Response(f.bytes, { headers: { "content-length": "101" } });
      }
      if (mode === "stream-oversize") {
        return new Response(Buffer.alloc(101));
      }
      if (mode === "truncated") {
        return new Response(f.bytes, {
          headers: { "content-length": String(f.bytes.length + 1) },
        });
      }
      if (mode === "hash") {
        return new Response("wrong bytes");
      }
      if (mode === "redirect-http") {
        return Response.redirect("http://example.com/unsafe", 302);
      }
      if (mode === "partial") {
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(f.bytes);
              c.error(new Error("broken stream"));
            },
          })
        );
      }
      controller.abort();
      return new Response(f.bytes);
    };
    await assert.rejects(
      acquireModel({
        ...f,
        consent: async () => true,
        fetcher,
        signal: controller.signal,
      })
    );
    assert.deepEqual(await readdir(f.directory), []);
  });
}
test("abort during streamed download cleans partial temp and never publishes weights", async (t) => {
  const f = await fixture(t);
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  const controller = new AbortController();
  const fetcher: typeof fetch = async () =>
    new Response(
      new ReadableStream({
        async pull(c) {
          reached.resolve();
          await release.promise;
          c.enqueue(f.bytes.subarray(4));
          c.close();
        },
        start(c) {
          c.enqueue(f.bytes.subarray(0, 4));
        },
      })
    );
  const result = acquireModel({
    ...f,
    consent: async () => true,
    fetcher,
    signal: controller.signal,
  });
  const rejection = assert.rejects(result, { name: "AbortError" });
  await reached.promise;
  controller.abort();
  release.resolve();
  await rejection;
  assert.deepEqual(await readdir(f.directory), []);
});
test("concurrent approvals share download; a concurrent decline does not inherit approval", async (t) => {
  const f = await fixture(t);
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  let calls = 0;
  const fetcher: typeof fetch = async () => {
    calls += 1;
    reached.resolve();
    await release.promise;
    return new Response(f.bytes);
  };
  const approved = acquireModel({ ...f, consent: async () => true, fetcher });
  await reached.promise;
  await assert.rejects(
    acquireModel({ ...f, consent: async () => false, fetcher }),
    ModelConsentError
  );
  const joined = Promise.withResolvers<void>();
  const second = acquireModel({
    ...f,
    consent: async () => {
      joined.resolve();
      return true;
    },
    fetcher,
  });
  await joined.promise;
  release.resolve();
  assert.equal(await approved, await second);
  assert.equal(calls, 1);
});
