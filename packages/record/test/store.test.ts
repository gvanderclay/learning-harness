import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, describe, it } from "node:test";
import { decodeFile } from "../src/file.ts";
import { isSessionId, sessionIdFor } from "../src/ids.ts";
import {
  openStore,
  RecordFileError,
  type RecordHandle,
  type RecordStore,
} from "../src/index.ts";
import {
  assistant,
  call,
  createRecord,
  end,
  lab,
  labsDirectory,
  removeLabs,
  result,
  send,
  sessionPath,
  settle,
  submit,
} from "./support.ts";

const closed = /closed/u;
const alreadyNamed = /already names a choice session/u;
const noSpec = /no spec/u;
const badLab = /not a lab name|does not exist|outside the labs directory/u;
const futureVersion = /version 2 is not supported/u;
const notJson = /is not JSON/u;
const malformed = /malformed/u;
const duplicateEntry = /two entries have id lab-material/u;
const cannotReadBack = /cannot be read back/u;
const otherToolName = /names other, but its call is note/u;
const inputIdTaken = /Entry id input:m2 is already saved/u;
const messageIdTaken = /Entry id input:m1 is already saved/u;

const stores: RecordStore[] = [];
const labsDirectories: string[] = [];
after(async () => {
  await Promise.all(stores.map((store) => store.close()));
  await Promise.all(labsDirectories.map(removeLabs));
});

async function fresh() {
  const labs = await labsDirectory();
  labsDirectories.push(labs);
  const store = await openStore(labs);
  stores.push(store);
  return { labs, store };
}

const noop = (): undefined => undefined;
const holder = join(import.meta.dirname, "hold-store.ts");
const anotherBackend = /Another backend holds the session store/u;

describe("store lease", () => {
  it("a second backend process cannot open the store until the first one dies", async () => {
    const labs = await labsDirectory();
    labsDirectories.push(labs);
    const child = spawn(process.execPath, [holder, labs], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const lines = createInterface({ input: child.stdout });
      const [line] = await once(lines, "line");
      assert.equal(line, "held");
      await assert.rejects(openStore(labs), anotherBackend);
    } finally {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    const store = await openStore(labs);
    stores.push(store);
  });

  it("the same process cannot open the store twice, and can again after closing it", async () => {
    const { labs, store } = await fresh();
    await assert.rejects(openStore(labs), anotherBackend);
    await store.close();
    const again = await openStore(labs);
    stores.push(again);
  });

  it("a closed store refuses opens and commits", async () => {
    const { store } = await fresh();
    const record = await createRecord(store);
    await store.close();
    await assert.rejects(store.open(record.view().id), closed);
    await assert.rejects(send(record, "m1", "hi"), closed);
  });

  it("closing a store refuses later creates at once, and closes the handles of running creates before it releases the lease", async () => {
    const { labs, store } = await fresh();
    const { promise: material, resolve } = Promise.withResolvers<string>();
    const running = store.create({
      createId: "early",
      initialMaterial: () => material,
      lab,
      mechanics: "choice",
    });
    const closing = store.close();
    const late = assert.rejects(createRecord(store, "late"), closed);
    let released = false;
    closing.then(() => {
      released = true;
    }, noop);
    await new Promise((settled) => setImmediate(settled));
    assert.equal(released, false, "close waits for the running create");

    resolve("The cache-stampede lab spec.");
    const early = await running;
    await closing;
    await late;
    await assert.rejects(send(early, "m1", "hi"), closed);
    const next = await openStore(labs);
    stores.push(next);
    await assert.rejects(
      readFile(sessionPath(labs, sessionIdFor(lab, "late"))),
      { code: "ENOENT" }
    );
  });
});

describe("create and open", () => {
  it("a retried create finds the same session and never asks for the material again", async () => {
    const { store } = await fresh();
    const first = await createRecord(store);
    let asked = 0;
    const again = await store.create({
      createId: "create-1",
      initialMaterial: () => {
        asked += 1;
        return Promise.resolve("other");
      },
      lab,
      mechanics: "choice",
    });
    assert.equal(again, first);
    assert.equal(asked, 0);
    const [material] = first.view().entries;
    assert.ok(material?.kind === "user" && material.origin === "lab-material");
    assert.equal(material.message.content, "The cache-stampede lab spec.");
  });

  it("a create retried by a new backend reopens the saved session", async () => {
    const { labs, store } = await fresh();
    const first = await createRecord(store);
    await send(first, "m1", "hello");
    await store.close();
    const next = await openStore(labs);
    stores.push(next);
    const again = await createRecord(next);
    assert.deepEqual(again.view().entries, first.view().entries);
  });

  it("a createId reused with other mechanics is refused while the session is open", async () => {
    const { store } = await fresh();
    await createRecord(store);
    await assert.rejects(
      store.create({
        createId: "create-1",
        initialMaterial: () => Promise.resolve("x"),
        lab,
        mechanics: "recall",
      }),
      alreadyNamed
    );
  });

  it("a createId reused with other mechanics is refused after a restart", async () => {
    const { labs, store } = await fresh();
    await createRecord(store);
    await store.close();
    const next = await openStore(labs);
    stores.push(next);
    await assert.rejects(
      next.create({
        createId: "create-1",
        initialMaterial: () => Promise.resolve("x"),
        lab,
        mechanics: "recall",
      }),
      alreadyNamed
    );
  });

  it("a failed initial-material read saves nothing", async () => {
    const { labs, store } = await fresh();
    await assert.rejects(
      store.create({
        createId: "create-2",
        initialMaterial: () => Promise.reject(new Error("no spec")),
        lab,
        mechanics: "choice",
      }),
      noSpec
    );
    await assert.rejects(
      readFile(sessionPath(labs, sessionIdFor(lab, "create-2"))),
      { code: "ENOENT" }
    );
    const record = await createRecord(store, "create-2");
    assert.equal(record.view().revision, 1);
  });

  it("lab names that leave the labs directory, and missing labs, are refused", async () => {
    const { labs, store } = await fresh();
    const outside = await labsDirectory();
    labsDirectories.push(outside);
    await symlink(join(outside, lab), join(labs, "escape"));
    await Promise.all(
      ["..", "../x", "a/b", "", "missing", "escape"].map((name) =>
        assert.rejects(
          store.create({
            createId: "c",
            initialMaterial: () => Promise.resolve("x"),
            lab: name,
            mechanics: "choice",
          }),
          badLab,
          name
        )
      )
    );
  });

  it("opening an unknown session returns null", async () => {
    const { store } = await fresh();
    const unknown = "0".repeat(32);
    assert.ok(isSessionId(unknown));
    assert.equal(await store.open(unknown), null);
  });

  const unreadable: [
    string,
    (saved: Record<string, unknown>) => string,
    RegExp,
  ][] = [
    [
      "a future version",
      (saved) => JSON.stringify({ ...saved, version: 2 }),
      futureVersion,
    ],
    ["truncated JSON", () => '{"version":1,"entries":[', notJson],
    [
      "a malformed entry",
      (saved) => JSON.stringify({ ...saved, entries: [{ kind: "user" }] }),
      malformed,
    ],
    [
      "an inconsistent transcript",
      (saved) =>
        JSON.stringify({
          ...saved,
          entries: [saved.entries, saved.entries].flat(),
        }),
      duplicateEntry,
    ],
  ];
  for (const [name, rewrite, message] of unreadable) {
    it(`a file with ${name} is refused, never replaced`, async () => {
      const { labs, store } = await fresh();
      const { id } = (await createRecord(store)).view();
      await store.close();
      const path = sessionPath(labs, id);
      const text = rewrite(JSON.parse(await readFile(path, "utf8")));
      await writeFile(path, text);
      const next = await openStore(labs);
      stores.push(next);
      await assert.rejects(
        next.open(id),
        (error) =>
          error instanceof RecordFileError && message.test(error.message)
      );
      assert.equal(await readFile(path, "utf8"), text);
    });
  }

  for (const field of ["id", "lab", "createId"] as const) {
    it(
      "creation retries refuse mismatched saved " +
        field +
        " without adopting or rewriting the record",
      async () => {
        const { labs, store } = await fresh();
        const { id } = (await createRecord(store)).view();
        await store.close();
        const path = sessionPath(labs, id);
        const original = JSON.parse(await readFile(path, "utf8"));
        const text = JSON.stringify({
          ...original,
          [field]: field === "id" ? "0".repeat(32) : "other",
        });
        await writeFile(path, text);
        const next = await openStore(labs);
        stores.push(next);
        const corrupt = (error: unknown) =>
          error instanceof RecordFileError && error.reason === "corrupt-record";
        await assert.rejects(createRecord(next), corrupt);
        await assert.rejects(next.open(id), corrupt);
        assert.equal(await readFile(path, "utf8"), text);
      }
    );
  }

  it("the sessions folder is made inside the lab on first use", async () => {
    const { labs, store } = await fresh();
    await mkdir(join(labs, "second-lab"));
    const record = await store.create({
      createId: "c",
      initialMaterial: () => Promise.resolve("x"),
      lab: "second-lab",
      mechanics: "recall",
    });
    const saved = JSON.parse(
      await readFile(
        join(labs, "second-lab", "sessions", `${record.view().id}.json`),
        "utf8"
      )
    );
    assert.equal(saved.version, 1);
    assert.equal(saved.lab, "second-lab");
  });
});

describe("commits that would save an unreadable file", () => {
  const note = call("note", {}, "n1");
  const cases: {
    readonly name: string;
    readonly refusal: RegExp;
    readonly run: (record: RecordHandle) => Promise<{
      readonly refused: () => Promise<unknown>;
      readonly allowed: () => Promise<unknown>;
    }>;
  }[] = [
    {
      name: "an assistant message with a NaN usage number",
      refusal: cannotReadBack,
      run: async (record) => {
        const turn = await send(record, "m1", "Start this lab.");
        const { usage, ...reply } = assistant("hi");
        const nan = { ...usage, cost: { ...usage.cost, total: Number.NaN } };
        return {
          allowed: () => end(record, turn, "a1", assistant("hi")),
          refused: () => end(record, turn, "a1", { ...reply, usage: nan }),
        };
      },
    },
    {
      name: "a tool result whose toolName differs from its call",
      refusal: otherToolName,
      run: async (record) => {
        const turn = await send(record, "m1", "Start this lab.");
        await end(record, turn, "a1", assistant([note]));
        return {
          allowed: () => end(record, turn, "r1", result(note)),
          refused: () =>
            end(record, turn, "r1", { ...result(note), toolName: "other" }),
        };
      },
    },
    {
      name: "an input whose generated id equals a saved message id",
      refusal: inputIdTaken,
      run: async (record) => {
        const turn = await send(record, "m1", "Start this lab.");
        await end(record, turn, "input:m2", assistant("hi"));
        await settle(record, turn);
        return {
          allowed: () => submit(record, "m3", { kind: "message", text: "x" }),
          refused: () => submit(record, "m2", { kind: "message", text: "x" }),
        };
      },
    },
    {
      name: "a message id equal to a saved input id",
      refusal: messageIdTaken,
      run: async (record) => {
        const turn = await send(record, "m1", "Start this lab.");
        return {
          allowed: () => end(record, turn, "a1", assistant("hi")),
          refused: () => end(record, turn, "input:m1", assistant("hi")),
        };
      },
    },
  ];
  for (const { name, refusal, run } of cases) {
    it(`${name} is refused with memory and disk unchanged, and the handle keeps committing`, async () => {
      const { labs, store } = await fresh();
      const record = await createRecord(store);
      const { allowed, refused } = await run(record);
      const path = sessionPath(labs, record.view().id);
      const saved = await readFile(path, "utf8");
      const view = record.view();

      await assert.rejects(refused(), refusal);
      assert.equal(record.view(), view);
      assert.equal(await readFile(path, "utf8"), saved);
      await allowed();
      assert.equal(record.view().revision, view.revision + 1);

      await store.close();
      const next = await openStore(labs);
      stores.push(next);
      assert.ok(
        await next.open(view.id),
        "the file on disk is always decodable"
      );
    });
  }
});

describe("the record owns its copies", () => {
  it("a message the caller changes after its commit stays as saved in memory and on disk", async () => {
    const { labs, store } = await fresh();
    const record = await createRecord(store);
    const turn = await send(record, "m1", "Start");
    const message = assistant("saved text");
    const committing = end(record, turn, "a1", message);
    message.content.push({ text: "queued, never saved", type: "text" });
    await committing;
    message.content.push({ text: "never saved", type: "text" });

    const disk = decodeFile(
      JSON.parse(await readFile(sessionPath(labs, record.view().id), "utf8"))
    );
    const memory = record.view().entries.at(-1);
    const saved = disk.entries.at(-1);
    assert.ok(memory?.kind === "assistant" && saved?.kind === "assistant");
    assert.deepEqual(memory.message.content, [
      { text: "saved text", type: "text" },
    ]);
    assert.deepEqual(
      memory.message,
      saved.message,
      "memory must contain only saved state"
    );
  });

  it("a view cannot be changed, so memory never runs ahead of disk", async () => {
    const { store } = await fresh();
    const record = await createRecord(store);
    const turn = await send(record, "m1", "Start");
    const committed = await end(record, turn, "a1", assistant("saved text"));
    assert.equal(committed.kind, "committed");
    assert.ok("view" in committed);
    assert.equal(committed.view, record.view());
    const last = record.view().entries.at(-1);
    assert.ok(last?.kind === "assistant");
    assert.throws(
      () => last.message.content.push({ text: "x", type: "text" }),
      TypeError
    );
    assert.deepEqual(last.message.content, [
      { text: "saved text", type: "text" },
    ]);
  });
});
