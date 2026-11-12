import assert from "node:assert/strict";
import fsp, { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { Sessions } from "@learning-harness/session";
import { createServer } from "../src/app.ts";
import {
  command,
  create,
  fixture,
  headers,
  historicalSession,
  lab,
  missingId,
  probeArgs,
  promptsDirectory,
  settled,
  snapshot,
  token,
} from "./support.ts";

const jsonContent = /application[/]json/u;
const eventContent = /text[/]event-stream/u;

const startMessage = { kind: "message", text: "Start this lab." };
const choiceQuestion = () =>
  fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
    stopReason: "toolUse",
  });

test("health has no auth or secrets, and an unready backend returns 503 rather than accepting work", async (t) => {
  const { app } = await fixture(t);
  const response = await app.inject("/health");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { ready: true });
  assert.ok(!response.body.includes(token));
  const unready = await createServer({ bearerToken: token });
  t.after(() => unready.close());
  const health = await unready.inject("/health");
  assert.equal(health.statusCode, 503);
  assert.deepEqual(health.json(), { ready: false });
  assert.equal(
    (await unready.inject({ headers, url: `/v1/sessions/${missingId}` }))
      .statusCode,
    503
  );
});

test("every non-health route requires the exact launch bearer token before parsing input", async (t) => {
  const { app } = await fixture(t);
  const routes = [
    { method: "POST", url: "/v1/learning-sessions" },
    { method: "GET", url: `/v1/sessions/${missingId}` },
    { method: "POST", url: `/v1/sessions/${missingId}/commands` },
    { method: "POST", url: `/v1/sessions/${missingId}/commands/check` },
    { method: "POST", url: `/v1/sessions/${missingId}/abort` },
    { method: "GET", url: `/v1/sessions/${missingId}/events` },
  ] as const;
  for await (const route of routes) {
    for await (const authorization of [
      "",
      "Bearer wrong",
      `bearer ${token}`,
      `Bearer ${token} `,
    ]) {
      const response = await app.inject({
        ...route,
        headers: { authorization },
      });
      assert.equal(response.statusCode, 401);
      assert.equal(response.json().code, "unauthorized");
    }
  }
});

test("legacy creation is not a route", async (t) => {
  const { app } = await fixture(t);
  const response = await app.inject({
    headers,
    method: "POST",
    payload: { createId: "legacy", lab, mechanics: "choice" },
    url: "/v1/sessions",
  });
  assert.equal(response.statusCode, 404);
});

test("create/open are explicit, idempotent, inert, redacted, and creation payload reuse is 409", async (t) => {
  const { app, core } = await fixture(t);
  const id = await create(app);
  assert.equal(await create(app), id);
  const view = await snapshot(app, id);
  assert.equal(view.id, id);
  assert.deepEqual(view.history, []);
  assert.equal(view.phase, "probe");
  assert.equal(core.state.callCount, 0);
  const mismatch = await app.inject({
    headers,
    method: "POST",
    payload: { createId: "test-create", mechanics: "recall" },
    url: "/v1/learning-sessions",
  });
  assert.equal(mismatch.statusCode, 409);
  assert.equal(mismatch.json().code, "id-reused");
});

test("learning creation validates structures; explicit lab choice validates paths, missing specs and escapes", async (t) => {
  const { app, labs } = await fixture(t);
  for await (const payload of [
    {},
    { createId: "x", mechanics: "quiz" },
    { createId: "", mechanics: "choice" },
    { createId: "x", injected: true, mechanics: "choice" },
    { createId: "x", lab, mechanics: "choice" },
  ]) {
    const response = await app.inject({
      headers,
      method: "POST",
      payload,
      url: "/v1/learning-sessions",
    });
    assert.equal(response.statusCode, 400, response.body);
  }
  const id = await create(app);
  for await (const invalid of [
    "",
    ".",
    "..",
    "../escape",
    "/escape",
    "a/b",
    "a\\b",
    "%2e%2e",
    "x\u0000",
  ]) {
    const response = await command(app, id, "invalid", {
      kind: "use-lab",
      lab: invalid,
    });
    assert.equal(response.statusCode, 400, invalid);
  }
  await mkdir(join(labs, "no-spec"));
  for await (const absent of ["missing-lab", "no-spec"]) {
    const response = await command(app, id, "missing", {
      kind: "use-lab",
      lab: absent,
    });
    assert.equal(response.statusCode, 404, response.body);
    assert.equal(response.json().code, "missing");
  }
  await symlink(join(labs, ".."), join(labs, "escape"));
  await mkdir(join(labs, "bad-spec"));
  await symlink(join(labs, lab, "spec.md"), join(labs, "bad-spec", "spec.md"));
  for await (const [escapingLab, status] of [
    ["escape", 400],
    ["bad-spec", 404],
  ] as const) {
    const response = await command(app, id, "escape", {
      kind: "use-lab",
      lab: escapingLab,
    });
    assert.equal(response.statusCode, status, response.body);
    assert.ok(!response.body.includes(labs));
  }
});

test("unknown sessions return 404 before SSE headers; malformed session identifiers are 400", async (t) => {
  const { app } = await fixture(t);
  for await (const suffix of ["", "/commands", "/abort", "/events"]) {
    const method =
      suffix === "/commands" || suffix === "/abort" ? "POST" : "GET";
    const response = await app.inject({
      headers,
      method,
      url: `/v1/sessions/${missingId}${suffix}`,
      ...(suffix === "/commands"
        ? { payload: { action: startMessage, id: "m" } }
        : {}),
    });
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().code, "missing");
    assert.match(response.headers["content-type"] ?? "", jsonContent);
    const invalid = await app.inject({
      headers,
      method,
      url: `/v1/sessions/not-an-id${suffix}`,
      ...(suffix === "/commands"
        ? { payload: { action: startMessage, id: "m" } }
        : {}),
    });
    assert.equal(invalid.statusCode, 400);
  }
});

test("untagged legacy session identifiers are invalid on every shared route", async (t) => {
  const { app } = await fixture(t);
  for await (const suffix of [
    "",
    "/commands",
    "/commands/check",
    "/abort",
    "/events",
  ]) {
    const response = await app.inject({
      headers,
      method:
        suffix === "/abort" || suffix.startsWith("/commands") ? "POST" : "GET",
      url: `/v1/sessions/${"0".repeat(32)}${suffix}`,
      ...(suffix.startsWith("/commands")
        ? { payload: { action: startMessage, id: "m" } }
        : {}),
    });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().code, "invalid");
    assert.match(response.headers["content-type"] ?? "", jsonContent);
  }
});

test("commands reject invalid structures and question identifiers without accepting input", async (t) => {
  const { app, core, sessions } = await fixture(t, [
    fauxAssistantMessage("A completed turn."),
  ]);
  const id = await create(app);
  for await (const action of [
    {},
    { kind: "other" },
    { kind: "message", text: "" },
    { kind: "message", text: 12 },
    { extra: true, kind: "continue" },
    { answer: { kind: "skip" }, kind: "answer", question: "raw-provider-id" },
    { answer: { kind: "skip" }, kind: "answer", question: "[1,0]" },
    { answer: { kind: "skip" }, kind: "answer", question: '["a",-1]' },
    {
      answer: { correct: true, kind: "skip" },
      kind: "answer",
      question: '["a",0]',
    },
  ]) {
    assert.equal(
      (await command(app, id, "bad", action)).statusCode,
      400,
      JSON.stringify(action)
    );
  }
  assert.equal((await command(app, id, "", startMessage)).statusCode, 400);
  assert.equal(
    (await command(app, id, "x".repeat(201), startMessage)).statusCode,
    400
  );
  assert.equal(core.state.callCount, 0);
  assert.deepEqual((await snapshot(app, id)).history, []);
  assert.equal(
    (
      await command(app, id, "unknown", {
        answer: { kind: "skip" },
        kind: "answer",
        question: '["absent",0]',
      })
    ).statusCode,
    404
  );
  await command(app, id, "m", startMessage);
  await settled(sessions, id);
  const cannot = await command(app, id, "cannot", { kind: "continue" });
  assert.equal(cannot.statusCode, 409);
  assert.equal(cannot.json().code, "cannot-continue");
});

test("pending cards hide solutions until an answer; answer retries read receipts and never regrade or rerun", async (t) => {
  // Explicit pre-feature control: this test covers baseline pending-card mechanics, not the
  // source-grounded admission gate, and keeps the historical exact card/order/key.
  // The reply to an answer poses the next card: a prose reply there would stall the probe and be
  // nudged (packages/session/src/stall.ts).
  const { app, labs, sessions, core } = await fixture(t, [
    choiceQuestion(),
    choiceQuestion(),
  ]);
  const id = await historicalSession(sessions, labs, "pending-cards");
  const accepted = await command(app, id, "m1", startMessage);
  assert.equal(accepted.statusCode, 202);
  await settled(sessions, id);
  const view = await snapshot(app, id);
  const card = view.history.find((item) => item.kind === "question");
  assert.ok(card?.kind === "question");
  assert.equal(card.reveal, undefined);
  assert.equal(card.answer, undefined);
  assert.ok(!JSON.stringify(view).includes(probeArgs.explanation));
  assert.ok(!JSON.stringify(view).includes("correctAnswer"));
  const pending = await command(app, id, "blocked", startMessage);
  assert.equal(pending.statusCode, 409);
  assert.equal(pending.json().code, "pending-question");
  assert.equal(
    (
      await app.inject({
        headers,
        method: "POST",
        url: `/v1/sessions/${id}/abort`,
      })
    ).statusCode,
    202
  );
  assert.deepEqual(await snapshot(app, id), view);
  const action = {
    answer: { confidence: 80, kind: "submit", values: ["many"] },
    kind: "answer",
    question: card.id,
  };
  const answer = await command(app, id, "a1", action);
  assert.equal(answer.statusCode, 202);
  await settled(sessions, id);
  const after = await snapshot(app, id);
  const answered = after.history.find((item) => item.kind === "question");
  assert.ok(answered?.kind === "question" && answered.answer?.kind === "probe");
  assert.equal(answered.answer.correct, true);
  assert.ok(answered.reveal?.kind === "probe");
  assert.equal(answered.reveal.explanation, probeArgs.explanation);
  const retried = await command(app, id, "a1", action);
  assert.equal(retried.statusCode, 202);
  assert.deepEqual(retried.json(), answer.json());
  assert.equal(core.state.callCount, 2);
  assert.equal(
    (await command(app, id, "a2", action)).json().code,
    "already-answered"
  );
  const reused = await command(app, id, "a1", {
    ...action,
    answer: { kind: "skip" },
  });
  assert.equal(reused.statusCode, 409);
  assert.equal(reused.json().code, "id-reused");
});

test("a sibling answer has a nullable receipt turn and skip never reveals its solution", async (t) => {
  // Explicit pre-feature control for sibling pending cards; the new-policy gate is covered by
  // the loopback and generated-client journeys.
  const { app, labs, sessions, core } = await fixture(t, [
    fauxAssistantMessage(
      [
        fauxToolCall("probe", probeArgs, { id: "first" }),
        fauxToolCall("probe", probeArgs, { id: "second" }),
      ],
      { stopReason: "toolUse" }
    ),
    // The reply to the answers poses the next card; prose would be nudged (stall.ts).
    choiceQuestion(),
  ]);
  const id = await historicalSession(sessions, labs, "sibling-cards");
  await command(app, id, "m", startMessage);
  await settled(sessions, id);
  const cards = (await snapshot(app, id)).history.filter(
    (item) => item.kind === "question"
  );
  assert.equal(cards.length, 2);
  const [first, second] = cards;
  assert.ok(first && second);
  const skipped = await command(app, id, "skip", {
    answer: { kind: "skip" },
    kind: "answer",
    question: first.id,
  });
  assert.equal(skipped.statusCode, 202);
  assert.equal(skipped.json().turn, null);
  assert.equal(core.state.callCount, 1);
  const saved = (await snapshot(app, id)).history.find(
    (item) => item.id === first.id
  );
  assert.ok(saved?.kind === "question" && saved.answer?.kind === "skipped");
  assert.equal(saved.reveal, undefined);
  const last = await command(app, id, "last", {
    answer: { kind: "skip" },
    kind: "answer",
    question: second.id,
  });
  assert.equal(last.statusCode, 202);
  assert.equal(typeof last.json().turn, "string");
  await settled(sessions, id);
  assert.equal(core.state.callCount, 2);
});

test("busy queues messages, accepts exact retries, refuses other commands, and abort is idempotent", async (t) => {
  const reached = Promise.withResolvers<void>();
  const { app, core } = await fixture(t, [
    async (_context, options) => {
      reached.resolve();
      await new Promise<void>((resolve) =>
        options?.signal?.addEventListener("abort", () => resolve(), {
          once: true,
        })
      );
      return fauxAssistantMessage("Aborted.");
    },
  ]);
  const id = await create(app);
  const accepted = await command(app, id, "m1", startMessage);
  await reached.promise;
  const replay = await command(app, id, "m1", startMessage);
  assert.equal(replay.statusCode, 202);
  assert.deepEqual(replay.json(), accepted.json());
  const queued = await command(app, id, "m2", startMessage);
  assert.equal(queued.statusCode, 202);
  assert.deepEqual((await snapshot(app, id)).queuedSteers, [
    { id: "input:m2", text: startMessage.text },
  ]);
  const busy = await command(app, id, "c", { kind: "continue" });
  assert.equal(busy.statusCode, 409);
  assert.equal(busy.json().code, "busy");
  const dismiss = await command(app, id, "d", {
    kind: "dismiss-steer",
    steer: "input:m2",
  });
  assert.equal(dismiss.statusCode, 202);
  assert.deepEqual(
    (
      await command(app, id, "d", { kind: "dismiss-steer", steer: "input:m2" })
    ).json(),
    dismiss.json()
  );
  assert.deepEqual((await snapshot(app, id)).queuedSteers, []);
  assert.equal(
    (
      await command(app, id, "d-late", {
        kind: "dismiss-steer",
        steer: "input:m2",
      })
    ).json().code,
    "steer-not-queued"
  );
  const reused = await command(app, id, "m1", {
    ...startMessage,
    text: "Different",
  });
  assert.equal(reused.statusCode, 409);
  assert.equal(reused.json().code, "id-reused");
  for await (const _index of [0, 1]) {
    assert.equal(
      (
        await app.inject({
          headers,
          method: "POST",
          url: `/v1/sessions/${id}/abort`,
        })
      ).statusCode,
      202
    );
  }
  assert.equal(core.state.callCount, 1);
});

test("corrupt and unsupported records stay typed 422 failures without rewriting their bytes", async (t) => {
  for await (const [text, code] of [
    ['{"version":99}', "unsupported-record"],
    ['{"version":1,"entries":[]}', "unsupported-record"],
    ["{broken", "corrupt-record"],
    ['{"version":2,"entries":[]}', "corrupt-record"],
  ] as const) {
    const { app, labs, models, sessions } = await fixture(t);
    const id = await create(app);
    await sessions.close();
    const path = join(labs, ".learning-harness", "sessions", `${id}.json`);
    await writeFile(path, text);
    const next = await Sessions.start({
      labsDirectory: labs,
      models,
      promptsDirectory,
    });
    const reopened = await createServer({ bearerToken: token, sessions: next });
    t.after(() => reopened.close());
    for await (const suffix of ["", "/events", "/commands", "/abort"]) {
      const response = await reopened.inject({
        headers,
        method: suffix === "/commands" || suffix === "/abort" ? "POST" : "GET",
        url: `/v1/sessions/${id}${suffix}`,
        ...(suffix === "/commands"
          ? { payload: { action: startMessage, id: "m" } }
          : {}),
      });
      assert.equal(response.statusCode, 422, response.body);
      assert.equal(response.json().code, code);
      assert.ok(!response.body.includes(labs));
    }
    assert.equal(await readFile(path, "utf8"), text);
  }
});

test("known disk failures are sanitized 503, while unexpected bugs stay sanitized 500", async (t) => {
  const { app } = await fixture(t);
  const id = await create(app);
  const original = fsp.stat;
  t.after(() => {
    fsp.stat = original;
    syncBuiltinESMExports();
  });
  for await (const code of ["EIO", "UNEXPECTED"]) {
    fsp.stat = (): Promise<never> =>
      Promise.reject(
        Object.assign(new Error(`private path ${token}`), { code })
      );
    syncBuiltinESMExports();
    const response = await command(app, id, code, { kind: "use-lab", lab });
    assert.equal(response.statusCode, code === "EIO" ? 503 : 500);
    assert.ok(!response.body.includes(token));
    assert.ok(!response.body.includes("private path"));
  }
});

test("durable accepted input interrupted by shutdown replays without running until explicit Continue", async (t) => {
  const { app, sessions, core, labs, models } = await fixture(t, [
    fauxAssistantMessage("Continued explicitly."),
  ]);
  const id = await create(app);
  const original = fsp.rename;
  let closing: Promise<void> | undefined;
  fsp.rename = async (from, to) => {
    await original(from, to);
    if (String(to).endsWith(".json")) {
      closing ??= sessions.close();
    }
  };
  syncBuiltinESMExports();
  const restore = () => {
    fsp.rename = original;
    syncBuiltinESMExports();
  };
  t.after(restore);
  const accepted = await command(app, id, "m", startMessage);
  restore();
  assert.equal(accepted.statusCode, 202);
  assert.ok(closing);
  await closing;
  await app.close();
  assert.equal(core.state.callCount, 0);
  const next = await Sessions.start({
    labsDirectory: labs,
    models,
    promptsDirectory,
  });
  const reopened = await createServer({ bearerToken: token, sessions: next });
  t.after(() => reopened.close());
  assert.equal(await create(reopened), id);
  const view = await snapshot(reopened, id);
  assert.equal(view.recovery.kind, "continue-required");
  assert.equal(view.history.length, 1);
  const replay = await command(reopened, id, "m", startMessage);
  assert.equal(replay.statusCode, 202);
  assert.deepEqual(replay.json(), accepted.json());
  assert.equal(core.state.callCount, 0);
  assert.equal(
    (await command(reopened, id, "c", { kind: "continue" })).statusCode,
    202
  );
  await settled(next, id);
  assert.equal(core.state.callCount, 1);
  assert.equal((await snapshot(reopened, id)).recovery.kind, "none");
});

test("an SSE success is 200 through inject and manager shutdown ends its body", async (t) => {
  const { app, sessions } = await fixture(t);
  const opened = Promise.withResolvers<void>();
  app.addHook("onRequest", (request, _reply, done) => {
    if (request.url.endsWith("/events")) {
      setImmediate(() => opened.resolve());
    }
    done();
  });
  const id = await create(app);
  const stream = app.inject({ headers, url: `/v1/sessions/${id}/events` });
  const receiving = Promise.resolve(stream);
  await opened.promise;
  await sessions.close();
  await app.close();
  const response = await receiving;
  assert.equal(response.statusCode, 200);
  assert.match(response.headers["content-type"] ?? "", eventContent);
  assert.ok(response.body.startsWith("event: snapshot\ndata: "));
});
