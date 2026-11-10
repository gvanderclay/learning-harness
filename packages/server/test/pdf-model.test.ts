import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { fixture, headers, rootScratch } from "./support.ts";

const sensitivePath = /Directory|\.scratch/u;

test("Settings GET never acquires; authenticated explicit start returns promptly, is idempotent, cancels only matching ID", async (t) => {
  let downloads = 0;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const { app, sessions } = await fixture(
    t,
    [],
    {},
    {
      model: {
        acquire: async (signal) => {
          downloads += 1;
          await gate;
          signal.throwIfAborted();
        },
        readiness: async () => "missing",
      },
      modelDirectory: join(rootScratch, "fake-pdf-models"),
      storeDirectory: join(rootScratch, "fake-pdf-store"),
    }
  );
  const url = "/v1/settings/pdf-model";
  assert.equal((await app.inject({ url })).statusCode, 401);
  const initial = await app.inject({ headers, url });
  assert.equal(initial.statusCode, 200);
  const { model } = initial.json();
  assert.equal(downloads, 0);
  assert.doesNotMatch(initial.body, sensitivePath);
  const payload = { id: "one", revision: model.revision, sha256: model.sha256 };
  assert.equal(
    (await app.inject({ method: "POST", payload, url })).statusCode,
    401
  );
  assert.equal(
    (
      await app.inject({
        headers,
        method: "POST",
        payload: { ...payload, revision: "wrong" },
        url,
      })
    ).statusCode,
    400
  );
  assert.equal(
    (
      await app.inject({
        headers,
        method: "POST",
        payload: { ...payload, url: "https://bad" },
        url,
      })
    ).statusCode,
    400
  );
  assert.equal(
    (await app.inject({ headers, method: "POST", payload, url })).statusCode,
    202
  );
  assert.equal(
    (await app.inject({ headers, method: "POST", payload, url })).statusCode,
    202
  );
  assert.equal(
    (
      await app.inject({
        headers,
        method: "POST",
        payload: { ...payload, id: "two" },
        url,
      })
    ).statusCode,
    409
  );
  assert.equal(downloads, 1);
  assert.equal(
    (
      await app.inject({
        headers,
        method: "POST",
        payload: { id: "stale" },
        url: `${url}/cancel`,
      })
    ).statusCode,
    409
  );
  assert.equal(
    (
      await app.inject({
        headers,
        method: "POST",
        payload: { id: "one" },
        url: `${url}/cancel`,
      })
    ).statusCode,
    202
  );
  finish();
  await sessions.pdfModel.drain();
  assert.equal((await app.inject({ headers, url })).json().state, "cancelled");
  await app.inject({ headers, method: "POST", payload, url });
  assert.equal(downloads, 1, "lost start receipt does not redownload");
});
