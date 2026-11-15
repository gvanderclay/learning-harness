import assert from "node:assert/strict";
import { watch } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import { createWebClient, resolveKetchBinary, runKetch } from "../src/index.ts";

const patterns = {
  abort: /abort/iu,
  description: /description/u,
  json: /JSON/u,
  markdown: /missing markdown string/u,
  raw: /missing raw_html string/u,
};
async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/web-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const binary = join(root, "ketch");
  await copyFile(new URL("fixtures/ketch.fixture", import.meta.url), binary);
  await chmod(binary, 0o755);
  return { binary, root };
}

test("decodes used fields, tolerates extras and exit-zero stderr, keeps the query as one argument", async (t) => {
  const { binary } = await fixture(t);
  const client = createWebClient(binary, {
    request: async () => new Response(null, { status: 403 }),
    resolve: async () => ["8.8.8.8"],
  });
  assert.ok(client);
  const query = "hello interview; $(not-a-command)";
  assert.deepEqual(await client.search(query, 7), [
    { description: query, title: "Result", url: "https://public.test/" },
  ]);
  assert.deepEqual(await client.search("-fPIC linker error"), [
    {
      description: "-fPIC linker error",
      title: "Result",
      url: "https://public.test/",
    },
  ]);
  const raw = JSON.parse(
    await runKetch(binary, ["search", "--json", "--limit", "7", "--", query])
  );
  assert.deepEqual(raw[0].args, [
    "search",
    "--json",
    "--limit",
    "7",
    "--",
    query,
  ]);
  const page = await client.fetch("https://public.test/page");
  assert.equal(page.title, "A page");
  assert.equal(
    page.markdown.length,
    1_100_010,
    "no subprocess maxBuffer or page cap"
  );
});

test("plain text and markdown preserve raw body bytes; HTML and unknown types keep normal extraction", async (t) => {
  const { binary } = await fixture(t);
  const body = "# Raw heading\r\n\r\n**Kept**  \r\n\r\n## Child\r\nbody\r\n";
  await Promise.all(
    [
      "text/plain",
      "text/markdown; charset=utf-8",
      "Text/Markdown; charset=UTF-8",
    ].map(async (contentType) => {
      const client = createWebClient(binary, {
        request: async (input) =>
          String(input).endsWith("/redirect")
            ? new Response(null, {
                headers: { "content-type": "text/html", location: "/raw" },
                status: 302,
              })
            : new Response(null, { headers: { "content-type": contentType } }),
        resolve: async () => ["8.8.8.8"],
      });
      assert.ok(client);
      assert.equal(
        (await client.fetch("https://public.test/redirect")).markdown,
        body
      );
      await assert.rejects(
        client.fetch("https://public.test/missing-field"),
        patterns.raw
      );
    })
  );
  await Promise.all(
    ["text/html", "application/pdf", "text/plainish", ""].map(
      async (contentType) => {
        const client = createWebClient(binary, {
          request: async () =>
            new Response(null, {
              headers: contentType ? { "content-type": contentType } : {},
            }),
          resolve: async () => ["8.8.8.8"],
        });
        assert.ok(client);
        assert.equal(
          (await client.fetch("https://public.test/raw")).markdown,
          "escaped/collapsed conversion must not be used"
        );
      }
    )
  );
});

test("malformed JSON, missing required fields and every observed nonzero status fail with stderr", async (t) => {
  const { binary } = await fixture(t);
  const client = createWebClient(binary, {
    request: async () => new Response(null),
    resolve: async () => ["8.8.8.8"],
  });
  assert.ok(client);
  await assert.rejects(
    client.fetch("https://public.test/missing-field"),
    patterns.markdown
  );
  await assert.rejects(client.search("invalid-json"), patterns.json);
  await assert.rejects(client.search("missing-field"), patterns.description);
  await Promise.all(
    [1, 2, 3, 4, 5, 6].map((code) =>
      assert.rejects(
        client.search(`exit:${code}`),
        new RegExp(`fixture failure exit:${code}`, "u")
      )
    )
  );
  await assert.rejects(runKetch(join(binary, "missing"), []));
});

test("abort mid-call sends SIGTERM, drains output and rejects cancellation without assuming its exit code", async (t) => {
  const { binary, root } = await fixture(t);
  const ready = join(root, "ready");
  const stop = new AbortController();
  const changed = new Promise<void>((done) => {
    const watcher = watch(root, (_event, name) => {
      if (name === "ready") {
        watcher.close();
        done();
      }
    });
    t.after(() => watcher.close());
  });
  const running = runKetch(
    binary,
    ["search", `wait:${ready}`, "--json"],
    stop.signal
  );
  const rejected = assert.rejects(running, patterns.abort);
  await changed;
  stop.abort();
  await rejected;
  assert.equal(await readFile(`${ready}.terminated`, "utf8"), "SIGTERM");
  await assert.rejects(runKetch(binary, [], stop.signal), patterns.abort);
});

test("binary resolution is anchored at ketch-cli; missing package, platform package or non-runnable binary disarms", async (t) => {
  const { binary, root } = await fixture(t);
  const entry = join(root, "entry.mjs");
  assert.equal(resolveKetchBinary(entry), null);
  const ketch = join(root, "node_modules/ketch-cli");
  await mkdir(ketch, { recursive: true });
  await writeFile(
    join(ketch, "package.json"),
    '{"name":"ketch-cli","version":"0.21.1"}'
  );
  assert.equal(resolveKetchBinary(entry), null);
  const platform = join(
    ketch,
    "node_modules",
    "@ketch-cli",
    `${process.platform}-${process.arch}`
  );
  await mkdir(join(platform, "bin"), { recursive: true });
  await writeFile(join(platform, "package.json"), '{"name":"fixture"}');
  const native = join(
    platform,
    "bin",
    process.platform === "win32" ? "ketch.exe" : "ketch"
  );
  await copyFile(binary, native);
  await chmod(native, 0o755);
  assert.equal(resolveKetchBinary(entry), native);
  await chmod(native, 0o644);
  assert.equal(resolveKetchBinary(entry), null);
  assert.equal(createWebClient(join(root, "missing")), null);
});
