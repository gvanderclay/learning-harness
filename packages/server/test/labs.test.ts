import assert from "node:assert/strict";
import fsp, {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { LabsWire } from "@learning-harness/contract";
import { Sessions } from "@learning-harness/session";
import { createServer } from "../src/app.ts";
import {
  command,
  create,
  fixture,
  headers,
  lab,
  probeArgs,
  promptsDirectory,
  settled,
  token,
} from "./support.ts";

const storeIdPattern = /^[a-f0-9]{64}$/u;
const privateText = /PRIVATE|correctAnswer|explanation|entries|spec\.md/u;

test("authenticated catalog has only name, Goal and resume metadata, reads saved IDs after restart without repair or tutor runs", async (t) => {
  const f = await fixture(t, [
    fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const unauthorized = await f.app.inject({ url: "/v1/labs" });
  assert.equal(unauthorized.statusCode, 401);
  const empty = await f.app.inject({ headers, url: "/v1/labs" });
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json<LabsWire>(), {
    config: { mechanics: "choice", storeId: f.sessions.storeId },
    labs: [
      {
        goal: "Explain fan-out.",
        id: lab,
        name: "Cache stampede",
        sessions: [],
        unavailableSessions: 0,
      },
    ],
    learningSessions: [],
    unavailableLearningSessions: 0,
  });
  assert.deepEqual(await readdir(join(f.labs, lab)), ["spec.md"]);
  const otherRoot = await fixture(t);
  assert.notEqual(otherRoot.sessions.storeId, f.sessions.storeId);
  const first = await create(f.app, "first");
  await command(f.app, first, "start", {
    kind: "message",
    text: "PRIVATE learner input",
  });
  await settled(f.sessions, first);
  const path = join(f.labs, lab, "sessions", `${first}.json`);
  const file = JSON.parse(await readFile(path, "utf8"));
  // A valid saved in-flight ticket must not be repaired just by browsing the catalog.
  file.turn = {
    command: "start",
    id: file.commands[0].receipt.turn,
    kind: "unfinished",
  };
  await writeFile(path, JSON.stringify(file));
  const before = await readFile(path, "utf8");
  const modifiedAt = (await stat(path)).mtimeMs;
  await f.app.close();

  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({
    bearerToken: token,
    mechanics: "recall",
    sessions,
  });
  t.after(() => app.close());
  const listing = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(listing.statusCode, 200, listing.body);
  assert.ok(!privateText.test(listing.body), listing.body);
  const catalog = listing.json<LabsWire>();
  assert.equal(catalog.config.mechanics, "recall");
  assert.equal(catalog.config.storeId, f.sessions.storeId);
  assert.match(catalog.config.storeId, storeIdPattern);
  assert.ok(!listing.body.includes(f.labs));
  assert.equal(catalog.labs[0]?.sessions[0]?.id, first);
  assert.equal(catalog.labs[0]?.sessions[0]?.mechanics, "choice");
  assert.equal(catalog.labs[0]?.sessions[0]?.phase, "probe");
  assert.equal(await readFile(path, "utf8"), before);
  assert.equal((await stat(path)).mtimeMs, modifiedAt);
  assert.deepEqual(
    (await app.inject({ headers, url: "/v1/labs" })).json(),
    catalog
  );
  // Launcher preference does not override explicit creation mechanics.
  const created = await app.inject({
    headers,
    method: "POST",
    payload: { createId: "explicit", lab, mechanics: "choice" },
    url: "/v1/sessions",
  });
  assert.equal(created.statusCode, 201);
});

test("catalog deterministic resume order, missing Goal fallback, malformed records, and symlink escapes", async (t) => {
  const f = await fixture(t);
  await mkdir(join(f.labs, "a-new"));
  await writeFile(
    join(f.labs, "a-new/spec.md"),
    "# New lab\r\n\r\n## Goal\r\n\r\nFirst line\r\nsecond line.\r\n\r\nNot the introduction.\r\n## Crux\r\nPRIVATE crux"
  );
  await mkdir(join(f.labs, "z-no-goal"));
  await writeFile(join(f.labs, "z-no-goal/spec.md"), "## Scope\nPRIVATE scope");
  await mkdir(join(f.labs, "not-a-lab"));
  const ids = [
    (await f.sessions.create({ createId: "a", lab, mechanics: "choice" })).id,
    (
      await f.sessions.create({
        createId: "b",
        lab: "a-new",
        mechanics: "recall",
      })
    ).id,
    (await f.sessions.create({ createId: "c", lab, mechanics: "recall" })).id,
  ];
  await f.app.close();
  await Promise.all(
    ids.map(async (id, index) => {
      const directory = index === 1 ? "a-new" : lab;
      const path = join(f.labs, directory, "sessions", `${id}.json`);
      const file = JSON.parse(await readFile(path, "utf8"));
      await writeFile(
        path,
        JSON.stringify({ ...file, updatedAt: 100 + index })
      );
    })
  );
  const recordDirectory = join(f.labs, lab, "sessions");
  await writeFile(
    join(recordDirectory, `${"0".repeat(32)}.json`),
    "{truncated"
  );
  await writeFile(
    join(recordDirectory, `${"1".repeat(32)}.json`),
    JSON.stringify({ version: 99 })
  );
  await writeFile(join(recordDirectory, "wrong-name.json"), "{}");
  await writeFile(
    join(recordDirectory, `${"2".repeat(32)}.json`),
    await readFile(join(recordDirectory, `${ids[0]}.json`))
  );
  await symlink(
    join(f.labs, "a-new/spec.md"),
    join(recordDirectory, `${"3".repeat(32)}.json`)
  );
  await symlink(f.labs, join(f.labs, "linked-lab"));
  await symlink(
    join(recordDirectory, `${"4".repeat(32)}.json`),
    join(recordDirectory, `${"4".repeat(32)}.json`)
  );
  await mkdir(join(f.labs, "loop-spec"));
  await symlink(
    join(f.labs, "loop-spec/spec.md"),
    join(f.labs, "loop-spec/spec.md")
  );
  await mkdir(join(f.labs, "bad-spec"));
  await symlink(
    join(f.labs, "a-new/spec.md"),
    join(f.labs, "bad-spec/spec.md")
  );
  await mkdir(join(f.labs, "bad-sessions"));
  await writeFile(join(f.labs, "bad-sessions/spec.md"), "# Unsafe sessions");
  await symlink(recordDirectory, join(f.labs, "bad-sessions/sessions"));

  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const response = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(response.statusCode, 200, response.body);
  const { labs } = response.json<LabsWire>();
  assert.deepEqual(
    labs.map((item) => item.id),
    [lab, "a-new", "z-no-goal"]
  );
  assert.deepEqual(
    labs[0]?.sessions.map((item) => item.id),
    [ids[2], ids[0]]
  );
  assert.equal(labs[0]?.unavailableSessions, 6);
  assert.equal(labs[1]?.goal, "First line\nsecond line.");
  assert.equal(labs[2]?.name, "z-no-goal");
  assert.equal(labs[2]?.goal, "");
  assert.ok(!privateText.test(response.body));
  // A poisoned unrelated sessions directory cannot prevent opening a safe record.
  const opened = await app.inject({ headers, url: `/v1/sessions/${ids[0]}` });
  assert.equal(opened.statusCode, 200, opened.body);
  assert.deepEqual(await readdir(join(f.labs, "z-no-goal")), ["spec.md"]);
});

test("catalog I/O failures use sanitized 503 responses, not empty success or leaked details", async (t) => {
  const { app } = await fixture(t);
  const original = fsp.readdir;
  t.after(() => {
    fsp.readdir = original;
    syncBuiltinESMExports();
  });
  fsp.readdir = (): Promise<never> =>
    Promise.reject(
      Object.assign(new Error(`PRIVATE ${token}`), { code: "EIO" })
    );
  syncBuiltinESMExports();
  const response = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(response.statusCode, 503);
  assert.ok(!response.body.includes(token));
  assert.ok(!response.body.includes("PRIVATE"));
});

test("a misplaced copy cannot shadow the catalog's genuine session after restart", async (t) => {
  const f = await fixture(t);
  const id = await create(f.app, "genuine");
  const path = join(f.labs, lab, "sessions", `${id}.json`);
  const original = await readFile(path, "utf8");
  await mkdir(join(f.labs, "a-other/sessions"), { recursive: true });
  await writeFile(join(f.labs, "a-other/spec.md"), "# Other lab");
  const misplaced = join(f.labs, "a-other/sessions", `${id}.json`);
  await writeFile(misplaced, original);
  await f.app.close();

  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const catalog = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(catalog.statusCode, 200, catalog.body);
  const { labs } = catalog.json<LabsWire>();
  assert.equal(labs.find((item) => item.id === lab)?.sessions[0]?.id, id);
  assert.deepEqual(labs.find((item) => item.id === "a-other")?.sessions, []);
  assert.equal(
    labs.find((item) => item.id === "a-other")?.unavailableSessions,
    1
  );
  const opened = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(opened.statusCode, 200, opened.body);
  assert.equal(opened.json().lab, lab);
  assert.equal(
    await create(app, "genuine"),
    id,
    "idempotent creation still finds the owner's record"
  );
  const conflict = await app.inject({
    headers,
    method: "POST",
    payload: { createId: "genuine", lab, mechanics: "recall" },
    url: "/v1/sessions",
  });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(await readFile(misplaced, "utf8"), original);
  assert.equal(await readFile(path, "utf8"), original);
});

for (const scenario of ["misplaced", "corrupt", "unsupported"] as const) {
  test(`no valid owner preserves the typed record error: ${scenario}`, async (t) => {
    const f = await fixture(t);
    const id = await create(f.app, "no-owner");
    const path = join(f.labs, lab, "sessions", `${id}.json`);
    const original = await readFile(path, "utf8");
    await f.app.close();
    let candidate = path;
    let text = "{truncated";
    if (scenario === "misplaced") {
      await mkdir(join(f.labs, "a-other/sessions"), { recursive: true });
      await writeFile(join(f.labs, "a-other/spec.md"), "# Other lab");
      candidate = join(f.labs, "a-other/sessions", `${id}.json`);
      text = original;
      await rm(path);
    } else if (scenario === "unsupported") {
      text = JSON.stringify({ ...JSON.parse(original), version: 99 });
    }
    await writeFile(candidate, text);
    const sessions = await Sessions.start({
      labsDirectory: f.labs,
      models: f.models,
      promptsDirectory,
    });
    const app = await createServer({ bearerToken: token, sessions });
    t.after(() => app.close());
    const response = await app.inject({ headers, url: `/v1/sessions/${id}` });
    assert.equal(response.statusCode, 422, response.body);
    assert.equal(
      response.json().code,
      scenario === "unsupported" ? "unsupported-record" : "corrupt-record"
    );
    assert.equal(await readFile(candidate, "utf8"), text);
  });
}

test("non-directory sessions layouts do not poison the catalog or unrelated opens", async (t) => {
  const f = await fixture(t);
  const id = await create(f.app);
  await mkdir(join(f.labs, "a-file"));
  await writeFile(join(f.labs, "a-file/spec.md"), "# File layout");
  await writeFile(join(f.labs, "a-file/sessions"), "not a directory");
  await mkdir(join(f.labs, "b-symlink"));
  await writeFile(join(f.labs, "b-symlink/spec.md"), "# Symlink layout");
  await writeFile(join(f.labs, "b-symlink/target"), "not a directory");
  await symlink(
    join(f.labs, "b-symlink/target"),
    join(f.labs, "b-symlink/sessions")
  );
  await f.app.close();

  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const catalog = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.deepEqual(
    catalog.json<LabsWire>().labs.map((item) => item.id),
    [lab]
  );
  const opened = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(opened.statusCode, 200, opened.body);
  await Promise.all(
    ["a-file", "b-symlink"].map(async (invalidLab) => {
      const response = await app.inject({
        headers,
        method: "POST",
        payload: {
          createId: "bad-layout",
          lab: invalidLab,
          mechanics: "choice",
        },
        url: "/v1/sessions",
      });
      assert.equal(response.statusCode, 400, response.body);
      assert.equal(response.json().code, "invalid");
    })
  );
});
