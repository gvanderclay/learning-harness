import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { chmod, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { serve } from "@learning-harness/server";
import { settled, start } from "../packages/session/test/support.ts";
import { prepareScrollPreview, scrollResponse } from "./faux-scroll.ts";
import { appendPreview, writePreviewControl } from "./preview-append.ts";

test("private preview control appends through HTTP and retries the same command only once", async (t) => {
  const { labs, sessions, scripted } = await start(
    t,
    Array.from({ length: 4 }, () => scrollResponse)
  );
  const session = await prepareScrollPreview(sessions);
  const token = randomBytes(32).toString("hex");
  const server = await serve({ bearerToken: token, sessions });
  t.after(() => server.close());
  const path = join(labs, "preview-control.json");
  const control = { port: server.port, session, token };
  await assert.rejects(
    writePreviewControl(path, { ...control, session: "0".repeat(32) })
  );
  const remove = await writePreviewControl(path, control);
  t.after(remove);
  // biome-ignore lint/suspicious/noBitwiseOperators: compare POSIX file permissions without type bits.
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await assert.rejects(writePreviewControl(path, control));
  const id = randomUUID();
  await appendPreview(path, id);
  await settled(await sessions.open(session));
  assert.equal(scripted.remainingResponses(), 1);
  await appendPreview(path, id);
  assert.equal(scripted.remainingResponses(), 1);
  await chmod(path, 0o644);
  await assert.rejects(appendPreview(path, randomUUID()));
  assert.equal(scripted.remainingResponses(), 1);
  await remove();
  await assert.rejects(stat(path));
});
