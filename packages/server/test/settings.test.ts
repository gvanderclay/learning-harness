import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { AllowedFoldersWire } from "@learning-harness/contract";
import { fixture, headers } from "./support.ts";

const path = "/v1/settings/allowed-folders";

test("allowed folders start empty, replace as a whole, report each folder's state and refuse relative paths", async (t) => {
  const { app, labs } = await fixture(t);
  const notes = join(labs, "notes");
  await mkdir(notes);
  const initial = await app.inject({ headers, method: "GET", url: path });
  assert.equal(initial.statusCode, 200);
  assert.deepEqual(initial.json(), { folders: [] });

  const saved = await app.inject({
    headers,
    method: "PUT",
    payload: { folders: [notes, join(labs, "gone"), notes] },
    url: path,
  });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json<AllowedFoldersWire>(), {
    folders: [
      { path: notes, status: "available" },
      { path: join(labs, "gone"), status: "unavailable" },
    ],
  });
  assert.deepEqual(
    (await app.inject({ headers, method: "GET", url: path })).json(),
    saved.json()
  );

  const relative = await app.inject({
    headers,
    method: "PUT",
    payload: { folders: ["notes"] },
    url: path,
  });
  assert.equal(relative.statusCode, 400);
  const extra = await app.inject({
    headers,
    method: "PUT",
    payload: { folders: [], home: true },
    url: path,
  });
  assert.equal(extra.statusCode, 400);
  assert.deepEqual(
    (await app.inject({ headers, method: "GET", url: path })).json(),
    saved.json(),
    "a refused update changes nothing"
  );
  const cleared = await app.inject({
    headers,
    method: "PUT",
    payload: { folders: [] },
    url: path,
  });
  assert.deepEqual(cleared.json(), { folders: [] });
});

test("allowed-folder routes require the launch bearer token", async (t) => {
  const { app } = await fixture(t);
  const read = await app.inject({ method: "GET", url: path });
  assert.equal(read.statusCode, 401);
  const write = await app.inject({
    method: "PUT",
    payload: { folders: ["/"] },
    url: path,
  });
  assert.equal(write.statusCode, 401);
});
