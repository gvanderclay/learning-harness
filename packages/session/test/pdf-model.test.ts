import assert from "node:assert/strict";
import { test } from "node:test";
import { MODEL } from "@learning-harness/pdf-search";
import { PdfModelAcquisition } from "../src/pdf-model.ts";

test("model acquisition is explicit, single-owned, idempotent and stale cancellation is harmless", async () => {
  let checks = 0;
  let downloads = 0;
  let ready = false;
  let finish!: () => void;
  const gate = () =>
    new Promise<void>((resolve) => {
      finish = resolve;
    });
  let completed = gate();
  const service = new PdfModelAcquisition({
    acquire: async (signal) => {
      downloads += 1;
      await completed;
      signal.throwIfAborted();
      ready = true;
    },
    readiness: () => {
      checks += 1;
      return Promise.resolve(ready ? "ready" : "missing");
    },
  });
  const statuses = await Promise.all([service.status(), service.status()]);
  assert.ok(statuses.every((status) => status.state === "missing"));
  assert.equal(checks, 1);
  assert.equal(downloads, 0);
  const payload = { id: "one", revision: MODEL.revision, sha256: MODEL.sha256 };
  assert.equal(service.start(payload).kind, "accepted");
  assert.equal(service.start(payload).kind, "accepted");
  assert.equal(downloads, 1);
  assert.equal(service.start({ ...payload, id: "two" }).kind, "busy");
  assert.equal(service.start({ ...payload, sha256: "wrong" }).kind, "invalid");
  assert.equal(service.cancel("stale"), false);
  service.cancel("one");
  finish();
  await service.drain();
  assert.equal((await service.status()).state, "cancelled");
  assert.equal(service.start(payload).kind, "accepted");
  assert.equal(downloads, 1, "lost receipt does not authorize another attempt");
  completed = gate();
  assert.equal(service.start({ ...payload, id: "two" }).kind, "accepted");
  assert.equal(service.cancel("one"), false);
  finish();
  await service.drain();
  assert.equal((await service.status()).state, "ready");
  await service.close();
});

test("shutdown cancels and drains acquisition, GET errors never acquire", async () => {
  let signal!: AbortSignal;
  let finish!: () => void;
  const work = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const service = new PdfModelAcquisition({
    acquire: async (s) => {
      signal = s;
      await work;
      s.throwIfAborted();
    },
    readiness: () => Promise.reject(new Error("unreadable /private/model")),
  });
  assert.equal((await service.status()).state, "failed");
  service.start({ id: "one", revision: MODEL.revision, sha256: MODEL.sha256 });
  const closing = service.close();
  assert.equal(signal.aborted, true);
  finish();
  await closing;
  assert.equal(
    service.start({ id: "two", revision: MODEL.revision, sha256: MODEL.sha256 })
      .kind,
    "closed"
  );
});
