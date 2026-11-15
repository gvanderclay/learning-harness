import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { checkURL, isPublicAddress } from "../src/guard.ts";

const publicDNS = async () => ["8.8.8.8"];
const patterns = {
  abort: /abort/iu,
  dns: /dns-error.test/u,
  empty: /empty.test/u,
  local: /127\.0\.0\.1/u,
  mixed: /mixed.test/u,
  refusing: /refusing/u,
};
test("all LearnHarness ranges and IPv4-mapped IPv6 are refused; public addresses pass", () => {
  const denied = [
    "0.0.0.0",
    "10.0.0.1",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "192.0.0.1",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "240.0.0.1",
    "::",
    "::1",
    "64:ff9b::1",
    "64:ff9b:1::1",
    "100::1",
    "2001:db8::1",
    "2002::1",
    "fc00::1",
    "fe80::1",
    "ff00::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:c0a8:101",
    "::ffff:a9fe:a9fe",
    "0:0:0:0:0:ffff:7f00:1",
    "::127.0.0.1",
    "::7f00:1",
    "::8.8.8.8",
    "fec0::1",
    "feff:ffff::1",
    "2001::1",
    "2001:0:ffff::1",
    "not-an-ip",
  ];
  for (const address of denied) {
    assert.equal(isPublicAddress(address), false, address);
  }
  for (const address of [
    "8.8.8.8",
    "1.1.1.1",
    "2606:4700:4700::1111",
    "::ffff:808:808",
  ]) {
    assert.equal(isPublicAddress(address), true, address);
  }
});
test("scheme, literal and mixed DNS refusals never request", async () => {
  const request = () => Promise.reject(new Error("must not request"));
  await Promise.all(
    [
      "file:///etc/hosts",
      "http://127.0.0.1/",
      "http://[::1]/",
      "http://[::127.0.0.1]/",
      "http://[::ffff:7f00:1]/",
    ].map((url) =>
      assert.rejects(checkURL(url, { request }), patterns.refusing)
    )
  );
  await assert.rejects(
    checkURL("https://mixed.test/", {
      request,
      resolve: async () => ["8.8.8.8", "127.0.0.1"],
    }),
    patterns.mixed
  );
  await assert.rejects(
    checkURL("https://empty.test/", { request, resolve: async () => [] }),
    patterns.empty
  );
  await assert.rejects(
    checkURL("https://dns-error.test/", {
      request,
      resolve: () => Promise.reject(new Error("lookup failed")),
    }),
    patterns.dns
  );
});
test("local fixture redirects are checked before a private hop; public and relative hops pass, including 403", async () => {
  let calls = 0;
  const server = createServer((req, res) => {
    calls += 1;
    if (req.url === "/private") {
      res.writeHead(302, { Location: "http://127.0.0.1/private" });
    } else if (req.url === "/start") {
      res.writeHead(302, { Location: "/forbidden" });
    } else if (req.url === "/ok") {
      res.writeHead(200);
    } else {
      res.writeHead(403);
    }
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  // Test-only transport: public DNS answers, but real HTTP responses from a local fixture.
  const request: typeof fetch = (url, init) =>
    fetch(
      `http://127.0.0.1:${address.port}${new URL(String(url)).pathname}`,
      init
    );
  try {
    await assert.rejects(
      checkURL("http://public.test/private", { request, resolve: publicDNS }),
      patterns.local
    );
    assert.equal(calls, 1);
    assert.deepEqual(
      await checkURL("http://public.test/start", {
        request,
        resolve: publicDNS,
      }),
      { contentType: null, url: "http://public.test/forbidden" }
    );
    assert.equal(calls, 3);
    assert.deepEqual(
      await checkURL("http://public.test/ok", { request, resolve: publicDNS }),
      { contentType: null, url: "http://public.test/ok" }
    );
    assert.equal(calls, 4);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
test("transport failures after address checks fall through, but abort never does", async () => {
  const request = () => Promise.reject(new Error("connection reset"));
  assert.deepEqual(
    await checkURL("https://public.test/", { request, resolve: publicDNS }),
    { contentType: null, url: "https://public.test/" }
  );
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(
    checkURL("https://public.test/", {
      request,
      resolve: publicDNS,
      signal: stop.signal,
    }),
    patterns.abort
  );
});

test("redirect cycles hand the already-checked URL to Ketch without repeating HTTP requests", async () => {
  const calls: string[] = [];
  const server = createServer((req, res) => {
    calls.push(req.url ?? "");
    const destinations: Record<string, string> = { "/a": "/b", "/b": "/a" };
    res.writeHead(302, { Location: destinations[req.url ?? ""] ?? "/self" });
    res.end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const stop = new AbortController();
  const request: typeof fetch = (url, init) => {
    // The test bounds its broken implementation without a production timeout/hop cap.
    if (calls.length >= 4) {
      stop.abort(new Error("redirect cycle did not terminate"));
    }
    return fetch(
      `http://127.0.0.1:${address.port}${new URL(String(url)).pathname}`,
      init
    );
  };
  try {
    assert.deepEqual(
      await checkURL("http://public.test/self", {
        request,
        resolve: publicDNS,
        signal: stop.signal,
      }),
      { contentType: null, url: "http://public.test/self" }
    );
    assert.deepEqual(calls, ["/self"]);
    calls.length = 0;
    assert.deepEqual(
      await checkURL("http://public.test/a", {
        request,
        resolve: publicDNS,
        signal: stop.signal,
      }),
      { contentType: null, url: "http://public.test/a" }
    );
    assert.deepEqual(calls, ["/a", "/b"]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});
