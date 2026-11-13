import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { chmod, stat } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { faux } from "@learning-harness/models";
import { serve } from "@learning-harness/server";
import { Sessions } from "@learning-harness/session";
import { memoryFolders } from "@learning-harness/sources";
import { sourceFolder } from "../packages/session/test/helpers/probe.ts";
import {
  labsDirectory,
  promptsDirectory,
  settled,
} from "../packages/session/test/support.ts";
import {
  prepareScrollPreview,
  scrollJourneyResponse,
  scrollWebClient,
} from "./faux-scroll.ts";
import { appendPreview, writePreviewControl } from "./preview-append.ts";

test("private preview control appends through HTTP and retries the same command only once", async (t) => {
  const source = await sourceFolder(t);
  const journey = scrollJourneyResponse({
    path: join(source, "guide.md"),
    quote: "Single-flight collapses concurrent misses into one database read",
  });
  const labs = await labsDirectory(t);
  const scripted = faux(Array.from({ length: 40 }, () => journey));
  const folders = memoryFolders();
  await folders.write({ folders: [source] });
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders, protectedRoots: [] },
    web: scrollWebClient,
  });
  t.after(() => sessions.close());
  const session = await prepareScrollPreview(sessions);
  const remaining = scripted.remainingResponses();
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
  assert.equal(scripted.remainingResponses(), remaining - 1);
  await appendPreview(path, id);
  assert.equal(scripted.remainingResponses(), remaining - 1);
  await chmod(path, 0o644);
  await assert.rejects(appendPreview(path, randomUUID()));
  assert.equal(scripted.remainingResponses(), remaining - 1);
  await remove();
  await assert.rejects(stat(path));
});
