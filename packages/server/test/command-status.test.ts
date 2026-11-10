import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { Sessions } from "@learning-harness/session";
import { createServer } from "../src/app.ts";
import {
  command,
  create,
  fixture,
  headers,
  promptsDirectory,
  settled,
  token,
} from "./support.ts";

test("checking an exact command gives inert authoritative acceptance evidence and rejects payload reuse", async (t) => {
  const f = await fixture(t, [fauxAssistantMessage("Saved reply.")]);
  const id = await create(f.app);
  const action = { kind: "message", text: "Exact opening." };
  const check = (payload = action) =>
    f.app.inject({
      headers,
      method: "POST",
      payload: { action: payload, id: "stable-start" },
      url: `/v1/sessions/${id}/commands/check`,
    });
  assert.deepEqual((await check()).json(), { accepted: false });
  assert.equal(f.core.state.callCount, 0);
  assert.equal(
    (await command(f.app, id, "stable-start", action)).statusCode,
    202
  );
  await settled(f.sessions, id);
  const path = join(f.labs, ".learning-harness", "sessions", `${id}.json`);
  const before = await readFile(path, "utf8");
  assert.deepEqual((await check()).json(), { accepted: true });
  assert.equal(
    (await check({ kind: "message", text: "Changed opening." })).statusCode,
    409
  );
  assert.equal(f.core.state.callCount, 1);
  assert.equal(await readFile(path, "utf8"), before);

  // A backend restart repairs an unfinished turn, but checking acceptance must not continue it.
  const file = JSON.parse(before);
  file.turn = {
    command: "stable-start",
    id: file.commands[0].receipt.turn,
    kind: "unfinished",
  };
  await writeFile(path, JSON.stringify(file));
  await f.app.close();
  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const response = await app.inject({
    headers,
    method: "POST",
    payload: { action, id: "stable-start" },
    url: `/v1/sessions/${id}/commands/check`,
  });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { accepted: true });
  const restored = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(restored.json().recovery.kind, "continue-required");
  assert.equal(f.core.state.callCount, 1);
});
