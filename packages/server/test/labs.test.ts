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

function recordDirectory(labs: string) {
  return join(labs, ".learning-harness", "sessions");
}

test("authenticated catalog has only lab introductions and learning resume metadata, without repair or tutor runs", async (t) => {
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
    labs: [{ goal: "Explain fan-out.", id: lab, name: "Cache stampede" }],
    learningSessions: [],
    unavailableLearningSessions: 0,
  });
  assert.deepEqual(await readdir(join(f.labs, lab)), ["spec.md"]);
  const otherRoot = await fixture(t);
  assert.notEqual(otherRoot.sessions.storeId, f.sessions.storeId);
  const first = await create(f.app, "first");
  await command(f.app, first, "start", {
    kind: "message",
    text: "Trace cache fan-out.",
  });
  await settled(f.sessions, first);
  const path = join(recordDirectory(f.labs), `${first}.json`);
  const file = JSON.parse(await readFile(path, "utf8"));
  // Browsing projects recovery state without repairing the durable in-flight ticket.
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
  assert.equal(catalog.learningSessions[0]?.id, first);
  assert.equal(catalog.learningSessions[0]?.mechanics, "choice");
  assert.equal(catalog.learningSessions[0]?.phase, "probe");
  assert.equal(catalog.learningSessions[0]?.title, "Trace cache fan-out.");
  assert.equal(await readFile(path, "utf8"), before);
  assert.equal((await stat(path)).mtimeMs, modifiedAt);
  assert.deepEqual(
    (await app.inject({ headers, url: "/v1/labs" })).json(),
    catalog
  );
  assert.equal(f.core.state.callCount, 1, "catalog browsing never infers");
  // Launcher preference does not override explicit creation mechanics.
  const created = await app.inject({
    headers,
    method: "POST",
    payload: { createId: "explicit", mechanics: "choice" },
    url: "/v1/learning-sessions",
  });
  assert.equal(created.statusCode, 201);
  const explicit = (await app.inject({ headers, url: "/v1/labs" }))
    .json<LabsWire>()
    .learningSessions.find((item) => item.id === created.json().id);
  assert.equal(explicit?.mechanics, "choice");
});

test("catalog sorts labs by ID and learning by saved time, with Goal fallback and unavailable-record counts", async (t) => {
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
    (await f.sessions.createLearning({ createId: "a", mechanics: "choice" }))
      .id,
    (await f.sessions.createLearning({ createId: "b", mechanics: "recall" }))
      .id,
    (await f.sessions.createLearning({ createId: "c", mechanics: "recall" }))
      .id,
  ];
  await f.app.close();
  const directory = recordDirectory(f.labs);
  await Promise.all(
    ids.map(async (id, index) => {
      const path = join(directory, `${id}.json`);
      const file = JSON.parse(await readFile(path, "utf8"));
      await writeFile(
        path,
        JSON.stringify({ ...file, updatedAt: 100 + index })
      );
    })
  );
  await writeFile(
    join(directory, `learning_${"0".repeat(32)}.json`),
    "{truncated"
  );
  await writeFile(
    join(directory, `learning_${"1".repeat(32)}.json`),
    JSON.stringify({ version: 99 })
  );
  await writeFile(join(directory, "wrong-name.json"), "{}");
  await writeFile(
    join(directory, `learning_${"2".repeat(32)}.json`),
    await readFile(join(directory, `${ids[0]}.json`))
  );
  await symlink(
    join(f.labs, "a-new/spec.md"),
    join(directory, `learning_${"3".repeat(32)}.json`)
  );
  const loop = join(directory, `learning_${"4".repeat(32)}.json`);
  await symlink(loop, loop);
  await symlink(f.labs, join(f.labs, "linked-lab"));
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

  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const response = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(response.statusCode, 200, response.body);
  const catalog = response.json<LabsWire>();
  assert.deepEqual(
    catalog.labs.map((item) => item.id),
    ["a-new", lab, "z-no-goal"]
  );
  assert.deepEqual(
    catalog.learningSessions.map((item) => item.id),
    [ids[2], ids[1], ids[0]]
  );
  assert.equal(catalog.unavailableLearningSessions, 6);
  assert.equal(catalog.labs[0]?.goal, "First line\nsecond line.");
  assert.equal(catalog.labs[2]?.name, "z-no-goal");
  assert.equal(catalog.labs[2]?.goal, "");
  assert.ok(!privateText.test(response.body));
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

test("lab-local record copies cannot shadow the canonical learning record or change creation identity", async (t) => {
  const f = await fixture(t);
  const id = await create(f.app, "genuine");
  const path = join(recordDirectory(f.labs), `${id}.json`);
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
  assert.deepEqual(
    catalog.json<LabsWire>().learningSessions.map((item) => item.id),
    [id]
  );
  const opened = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(opened.statusCode, 200, opened.body);
  assert.ok(!("lab" in opened.json()));
  assert.equal(await create(app, "genuine"), id);
  const conflict = await app.inject({
    headers,
    method: "POST",
    payload: { createId: "genuine", mechanics: "recall" },
    url: "/v1/learning-sessions",
  });
  assert.equal(conflict.statusCode, 409, conflict.body);
  assert.equal(await readFile(misplaced, "utf8"), original);
  assert.equal(await readFile(path, "utf8"), original);
});

for (const scenario of ["misplaced", "corrupt", "unsupported"] as const) {
  test(`canonical record identity failures remain typed and do not rewrite bytes: ${scenario}`, async (t) => {
    const f = await fixture(t);
    const id = await create(f.app, "no-owner");
    const path = join(recordDirectory(f.labs), `${id}.json`);
    const original = await readFile(path, "utf8");
    await f.app.close();
    let text = "{truncated";
    if (scenario === "misplaced") {
      text = JSON.stringify({
        ...JSON.parse(original),
        createId: "different-identity",
      });
    } else if (scenario === "unsupported") {
      text = JSON.stringify({ ...JSON.parse(original), version: 99 });
    }
    await writeFile(path, text);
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
    assert.equal(await readFile(path, "utf8"), text);
  });
}

test("unused lab-local session layouts do not affect introductions or neutral-record opens", async (t) => {
  const f = await fixture(t);
  const id = await create(f.app);
  await mkdir(join(f.labs, "a-file"));
  await writeFile(join(f.labs, "a-file/spec.md"), "# File layout");
  await writeFile(join(f.labs, "a-file/sessions"), "not a directory");
  await mkdir(join(f.labs, "b-symlink"));
  await writeFile(join(f.labs, "b-symlink/spec.md"), "# Symlink layout");
  await symlink(recordDirectory(f.labs), join(f.labs, "b-symlink/sessions"));
  const catalog = await f.app.inject({ headers, url: "/v1/labs" });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.deepEqual(
    catalog.json<LabsWire>().labs.map((item) => item.id),
    ["a-file", "b-symlink", lab]
  );
  const opened = await f.app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(opened.statusCode, 200, opened.body);
});

for (const layout of [
  "root-symlink",
  "sessions-symlink",
  "sessions-file",
] as const) {
  test(`neutral storage rejects unsafe directory layouts without writes: ${layout}`, async (t) => {
    const f = await fixture(t);
    const target = join(f.labs, "private-target");
    await mkdir(target);
    const storage = join(f.labs, ".learning-harness");
    if (layout === "root-symlink") {
      await symlink(target, storage);
    } else {
      await mkdir(storage);
      if (layout === "sessions-symlink") {
        await symlink(target, join(storage, "sessions"));
      } else {
        await writeFile(join(storage, "sessions"), "PRIVATE not a directory");
      }
    }
    const created = await f.app.inject({
      headers,
      method: "POST",
      payload: { createId: "unsafe-store", mechanics: "choice" },
      url: "/v1/learning-sessions",
    });
    assert.equal(created.statusCode, 400, created.body);
    assert.equal(created.json().code, "invalid");
    assert.ok(!created.body.includes(f.labs));
    const listing = await f.app.inject({ headers, url: "/v1/labs" });
    assert.equal(listing.statusCode, 400, listing.body);
    assert.ok(!listing.body.includes(f.labs));
    assert.deepEqual(await readdir(target), []);
    if (layout === "sessions-file") {
      assert.equal(
        await readFile(join(storage, "sessions"), "utf8"),
        "PRIVATE not a directory"
      );
    }
  });
}

test("a symlinked neutral record is unavailable and cannot expose its target", async (t) => {
  const f = await fixture(t);
  const id = await create(f.app);
  const path = join(recordDirectory(f.labs), `${id}.json`);
  await f.app.close();
  const target = join(f.labs, "private-record.json");
  const original = await readFile(path);
  await writeFile(target, original);
  await rm(path);
  await symlink(target, path);
  const sessions = await Sessions.start({
    labsDirectory: f.labs,
    models: f.models,
    promptsDirectory,
  });
  const app = await createServer({ bearerToken: token, sessions });
  t.after(() => app.close());
  const catalog = await app.inject({ headers, url: "/v1/labs" });
  assert.equal(catalog.statusCode, 200, catalog.body);
  assert.equal(catalog.json<LabsWire>().unavailableLearningSessions, 1);
  assert.deepEqual(catalog.json<LabsWire>().learningSessions, []);
  const opened = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(opened.statusCode, 400, opened.body);
  assert.ok(!opened.body.includes(f.labs));
  assert.deepEqual(await readFile(target), original);
});
