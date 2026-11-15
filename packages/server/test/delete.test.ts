import assert from "node:assert/strict";
import { open, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { createServer } from "../src/app.ts";
import { commandFromWire } from "../src/boundary.ts";
import {
  assessment,
  command,
  create,
  fixture,
  headers,
  historicalSession,
  missingId,
  probeArgs,
  promptsDirectory,
  settled,
  snapshot,
  startSessions,
  token,
} from "./support.ts";

test("deleting exactly one session removes its reviews, attempts and receipts, leaving other records and reviews", async (t) => {
  const f = await fixture(
    t,
    Array.from({ length: 4 }, () =>
      fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
        stopReason: "toolUse",
      })
    )
  );
  const ids: string[] = [];
  for await (const name of ["delete", "keep"]) {
    const id = await historicalSession(f.sessions, f.labs, name);
    ids.push(id);
    assert.equal(
      (await command(f.app, id, name, { kind: "message", text: name }))
        .statusCode,
      202
    );
    await settled(f.sessions, id);
    const question = (await snapshot(f.app, id)).history.find(
      (entry) => entry.kind === "question"
    );
    assert.ok(question?.kind === "question");
    assert.equal(
      (
        await command(f.app, id, `${name}-answer`, {
          answer: { dontKnow: true, kind: "submit" },
          kind: "answer",
          question: question.id,
        })
      ).statusCode,
      202
    );
    await settled(f.sessions, id);
    const response = await f.app.inject({
      headers,
      method: "POST",
      payload: {
        id: `${name}-enroll`,
        kind: "enroll",
        questionId: question.id,
        sessionId: id,
      },
      url: "/v1/review/commands",
    });
    assert.equal(response.statusCode, 200, response.body);
  }
  const [removed, kept] = ids;
  assert.ok(removed && kept);
  const path = (id: string) =>
    join(f.labs, ".learning-harness", "sessions", `${id}.json`);
  const other = await readFile(path(kept), "utf8");
  const progressPath = join(f.labs, ".learning-harness", "progress.json");
  const progress = JSON.parse(await readFile(progressPath, "utf8"));
  const item = progress.items.find(
    (i: { sessionId: string }) => i.sessionId === removed
  );
  item.dueAt = 0;
  await writeFile(progressPath, JSON.stringify(progress));
  assert.equal(
    (await f.app.inject({ headers, url: "/v1/review" })).statusCode,
    200
  );
  const attempt = await f.app.inject({
    headers,
    method: "POST",
    payload: { id: "start-review", itemId: item.id, kind: "start", version: 0 },
    url: "/v1/review/commands",
  });
  assert.equal(attempt.statusCode, 200, attempt.body);
  assert.equal(
    (
      await f.app.inject({
        headers,
        method: "DELETE",
        url: `/v1/sessions/${removed}`,
      })
    ).statusCode,
    200
  );
  assert.ok(
    !(await readdir(join(f.labs, ".learning-harness", "sessions"))).includes(
      `${removed}.json`
    )
  );
  assert.equal(await readFile(path(kept), "utf8"), other);
  const after = JSON.parse(await readFile(progressPath, "utf8"));
  assert.deepEqual(
    after.items.map((i: { sessionId: string }) => i.sessionId),
    [kept]
  );
  assert.deepEqual(after.attempts, []);
  assert.equal(after.receipts.length, 1);
  assert.equal(after.receipts[0].outcome.item.sessionId, kept);
  assert.equal(
    (await f.app.inject({ headers, url: `/v1/sessions/${removed}` }))
      .statusCode,
    404
  );
  assert.equal(
    (
      await f.app.inject({
        headers,
        method: "DELETE",
        url: `/v1/sessions/${removed}`,
      })
    ).statusCode,
    404
  );
  assert.equal(
    (
      await f.app.inject({
        headers,
        method: "POST",
        payload: {
          id: "start-review",
          itemId: item.id,
          kind: "start",
          version: 0,
        },
        url: "/v1/review/commands",
      })
    ).statusCode,
    404
  );
  await snapshot(f.app, kept);
  // Simulate an orphaned aggregate left by an interrupted/older cleanup. Neither inbox
  // projection nor receipt replay may bring its copied question/key back.
  await writeFile(progressPath, JSON.stringify(progress));
  const inbox = await f.app.inject({ headers, url: "/v1/review" });
  assert.equal(inbox.statusCode, 200, inbox.body);
  assert.deepEqual(
    inbox.json().items.map((i: { sessionId: string }) => i.sessionId),
    [kept]
  );
  const replay = await f.app.inject({
    headers,
    method: "POST",
    payload: {
      id: "delete-enroll",
      kind: "enroll",
      questionId: item.questionId,
      sessionId: removed,
    },
    url: "/v1/review/commands",
  });
  assert.equal(replay.statusCode, 404, replay.body);
});

test("a listed session remains deletable when opening cannot save its crash repair", async (t) => {
  const f = await fixture(t, [fauxAssistantMessage("Ready.")]);
  const id = await create(f.app);
  assert.equal(
    (await command(f.app, id, "opening", { kind: "message", text: "Learn" }))
      .statusCode,
    202
  );
  await settled(f.sessions, id);
  await f.app.close();
  const path = join(f.labs, ".learning-harness", "sessions", `${id}.json`);
  const raw = JSON.parse(await readFile(path, "utf8"));
  raw.turn = { command: "opening", id: "turn:opening", kind: "unfinished" };
  await writeFile(path, JSON.stringify(raw));
  const before = await readFile(path, "utf8");
  const sessions = await startSessions({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const file = await open(path, "r");
  const prototype = Object.getPrototypeOf(file);
  await file.close();
  // A real save failure, without making reads or unlink fail. Listing projects
  // crash repair without writing; deletion has no need to persist that repair.
  t.mock.method(prototype, "writeFile", () =>
    Promise.reject(
      Object.assign(new Error("injected repair write EIO"), { code: "EIO" })
    )
  );
  const listed = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(listed.statusCode, 200, listed.body);
  assert.ok(
    listed.json().learningSessions.some((row: { id: string }) => row.id === id)
  );
  const opened = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(opened.statusCode, 503, opened.body);
  assert.equal(await readFile(path, "utf8"), before);
  const removed = await app.inject({
    headers,
    method: "DELETE",
    url: `/v1/sessions/${id}`,
  });
  assert.equal(removed.statusCode, 200, removed.body);
  assert.ok(
    !(await readdir(join(f.labs, ".learning-harness", "sessions"))).includes(
      `${id}.json`
    )
  );
});

test("delete authenticates, rejects escaping IDs and symlink records, and reports unknown IDs", async (t) => {
  const { app, labs } = await fixture(t);
  const id = await create(app);
  const url = `/v1/sessions/${id}`;
  assert.equal((await app.inject({ method: "DELETE", url })).statusCode, 401);
  assert.equal(
    (
      await app.inject({
        headers,
        method: "DELETE",
        url: `/v1/sessions/${missingId}`,
      })
    ).statusCode,
    404
  );
  for await (const invalid of [
    "..%2f..%2fvictim",
    "%2foutside",
    "learning_invalid",
  ]) {
    assert.equal(
      (
        await app.inject({
          headers,
          method: "DELETE",
          url: `/v1/sessions/${invalid}`,
        })
      ).statusCode,
      400
    );
  }
  const victim = join(labs, "victim.json");
  await writeFile(victim, "must remain");
  await symlink(
    victim,
    join(labs, ".learning-harness", "sessions", `${missingId}.json`)
  );
  const linked = await app.inject({
    headers,
    method: "DELETE",
    url: `/v1/sessions/${missingId}`,
  });
  assert.equal(linked.statusCode, 400, linked.body);
  assert.equal(await readFile(victim, "utf8"), "must remain");
  await snapshot(app, id);
});

test("delete aborts a running turn, serializes new commands and notifies every watcher before closing", {
  timeout: 10_000,
}, async (t) => {
  const reached = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  t.after(() => release.resolve());
  const f = await fixture(t, [
    async (_context, options) => {
      reached.resolve();
      await new Promise<void>((resolve) =>
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        })
      );
      aborted.resolve();
      await release.promise;
      return fauxAssistantMessage("Stopped.");
    },
  ]);
  const id = await create(f.app);
  const other = await create(f.app, "other-during-delete");
  assert.equal(
    (await command(f.app, id, "run", { kind: "message", text: "Start" }))
      .statusCode,
    202
  );
  await reached.promise;
  const session = await f.sessions.open(
    id as Parameters<typeof f.sessions.open>[0]
  );
  const feeds = await Promise.all([session.watch(), session.watch()]);
  const events = feeds.map(async (feed) => {
    const seen: string[] = [];
    for await (const event of feed.events) {
      seen.push(event.type);
    }
    return seen;
  });
  const deleting = f.app.inject({
    headers,
    method: "DELETE",
    url: `/v1/sessions/${id}`,
  });
  // inject starts when awaited/then'd, not at construction.
  const result = deleting.then((response) => response);
  await aborted.promise;
  // The provider has acknowledged Abort but has not finished stopping. Another
  // session must still acquire/open, rather than waiting behind its shutdown.
  await snapshot(f.app, other);
  const late = commandFromWire({
    action: { kind: "message", text: "Too late" },
    id: "late",
  });
  assert.ok(late);
  assert.equal(
    await session.submit(late).then(
      () => 202,
      () => 404
    ),
    404
  );
  release.resolve();
  assert.equal((await result).statusCode, 200);
  for (const seen of await Promise.all(events)) {
    assert.equal(seen.at(-1), "session_deleted");
  }
  assert.equal(
    (await f.app.inject({ headers, url: `/v1/sessions/${id}` })).statusCode,
    404
  );
});

test("practice still opens and runs from its own snapshot after deleting its source", async (t) => {
  const f = await fixture(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", { assessment }), {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage("Done."),
    fauxAssistantMessage(
      fauxToolCall("plan_init", {
        mermaid: "graph TD\n a[Cache misses] --> b[Shared work]",
      }),
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("Route proposed."),
    fauxAssistantMessage(
      fauxToolCall("problem", {
        mode: "recall",
        modelSolution: "One read.",
        statement: "What work is shared?",
      }),
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("Think about the shared read."),
  ]);
  const source = await historicalSession(f.sessions, f.labs, "source");
  assert.equal(
    (await command(f.app, source, "plan", { kind: "message", text: "Plan" }))
      .statusCode,
    202
  );
  await settled(f.sessions, source);
  const created = await f.app.inject({
    headers,
    method: "POST",
    payload: {
      createId: "practice",
      mechanics: "choice",
      practiceFrom: source,
    },
    url: "/v1/learning-sessions",
  });
  assert.equal(created.statusCode, 201, created.body);
  const { id } = created.json<{ id: string }>();
  assert.equal(
    (
      await f.app.inject({
        headers,
        method: "DELETE",
        url: `/v1/sessions/${source}`,
      })
    ).statusCode,
    200
  );
  assert.equal((await snapshot(f.app, id)).phase, "practice");
  assert.equal(
    (
      await command(f.app, id, "practice", {
        kind: "message",
        text: "Start practice",
      })
    ).statusCode,
    202
  );
  await settled(f.sessions, id);
  assert.ok(
    (await snapshot(f.app, id)).history.some(
      (item) => item.kind === "practice-problem"
    )
  );
});
