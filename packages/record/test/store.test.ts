import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, describe, it } from "node:test";
import { decodeFile } from "../src/file.ts";
import { isSessionId, learningSessionIdFor } from "../src/ids.ts";
import {
  openStore,
  RecordFileError,
  type RecordHandle,
  type RecordStore,
} from "../src/index.ts";
import {
  assistant,
  call,
  createHistorical,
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
const alreadyNamed = /different creation request/u;
const badLab = /not a lab name|does not exist|outside the labs directory/u;
const futureVersion = /version 3 is not supported/u;
const notJson = /is not JSON/u;
const malformed = /malformed/u;
const duplicateEntry = /two entries have id input:m1/u;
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
  const store = await openStore(labs, join(labs, "../learning"));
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
      await assert.rejects(
        openStore(labs, join(labs, "../learning")),
        anotherBackend
      );
    } finally {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    const store = await openStore(labs, join(labs, "../learning"));
    stores.push(store);
  });

  it("the same process cannot open the store twice, and can again after closing it", async () => {
    const { labs, store } = await fresh();
    await assert.rejects(
      openStore(labs, join(labs, "../learning")),
      anotherBackend
    );
    await store.close();
    const again = await openStore(labs, join(labs, "../learning"));
    stores.push(again);
  });

  it("a closed store refuses opens and commits", async () => {
    const { labs, store } = await fresh();
    const record = await createRecord(store, labs);
    await store.close();
    await assert.rejects(store.open(record.view().id), closed);
    await assert.rejects(send(record, "m1", "hi"), closed);
  });

  it("closing a store refuses later creates at once, and closes the handles of running creates before it releases the lease", async () => {
    const { labs, store } = await fresh();
    const running = store.createLearning({
      createId: "early",
      mechanics: "choice",
    });
    const closing = store.close();
    const late = assert.rejects(
      store.createLearning({ createId: "late", mechanics: "choice" }),
      closed
    );
    let released = false;
    closing.then(() => {
      released = true;
    }, noop);
    await new Promise((settled) => setImmediate(settled));
    assert.equal(released, false, "close waits for the running create");

    const early = await running;
    await closing;
    await late;
    await assert.rejects(send(early, "m1", "hi"), closed);
    const next = await openStore(labs, join(labs, "../learning"));
    stores.push(next);
    await assert.rejects(
      readFile(sessionPath(labs, learningSessionIdFor("late"))),
      { code: "ENOENT" }
    );
  });
});

describe("create and open", () => {
  it("preserves provider-billed cost provenance without inventing it for older usage", async () => {
    await Promise.all(
      [undefined, false, true].map(async (totalFromProvider) => {
        const { labs, store } = await fresh();
        const record = await createRecord(store, labs);
        const turn = await send(record, "input", "hello");
        const message = assistant("reply");
        if (totalFromProvider !== undefined) {
          message.usage = {
            ...message.usage,
            cost: { ...message.usage.cost, total: 0.12, totalFromProvider },
          };
        }
        await end(record, turn, "reply", message);
        await settle(record, turn);
        await store.close();
        const next = await openStore(labs, join(labs, "../learning"));
        stores.push(next);
        const reopened = await next.open(record.view().id);
        assert.ok(reopened);
        const saved = reopened.record
          .view()
          .entries.find((entry) => entry.kind === "assistant");
        assert.ok(saved?.kind === "assistant");
        assert.deepEqual(saved.message.usage, message.usage);
        assert.equal(
          Object.hasOwn(saved.message.usage.cost, "totalFromProvider"),
          totalFromProvider !== undefined
        );
      })
    );
  });

  it("a retried create finds the same neutral session without adding material", async () => {
    const { labs, store } = await fresh();
    const first = await createRecord(store, labs);
    const again = await createHistorical(store, labs, {
      createId: "create-1",
      mechanics: "choice",
    });
    assert.equal(again, first);
    assert.deepEqual(first.view().entries, []);
  });

  it("a create retried by a new backend reopens the saved session", async () => {
    const { labs, store } = await fresh();
    const first = await store.createLearning({
      createId: "create-1",
      mechanics: "choice",
    });
    await send(first, "m1", "hello");
    await store.close();
    const next = await openStore(labs, join(labs, "../learning"));
    stores.push(next);
    const again = await next.createLearning({
      createId: "create-1",
      mechanics: "choice",
    });
    assert.deepEqual(again.view().entries, first.view().entries);
  });

  it("a createId reused with other mechanics is refused while the session is open", async () => {
    const { store } = await fresh();
    await store.createLearning({ createId: "create-1", mechanics: "choice" });
    await assert.rejects(
      store.createLearning({ createId: "create-1", mechanics: "recall" }),
      alreadyNamed
    );
  });

  it("a createId reused with other mechanics is refused after a restart", async () => {
    const { labs, store } = await fresh();
    await createRecord(store, labs);
    await store.close();
    const next = await openStore(labs, join(labs, "../learning"));
    stores.push(next);
    await assert.rejects(
      next.createLearning({
        createId: "create-1",
        mechanics: "recall",
      }),
      alreadyNamed
    );
  });

  it("lab names that leave the labs directory, and missing labs, are refused", async () => {
    const { labs, store } = await fresh();
    const outside = await labsDirectory();
    labsDirectories.push(outside);
    await symlink(join(outside, lab), join(labs, "escape"));
    await Promise.all(
      ["..", "../x", "a/b", "", "missing", "escape"].map((name) =>
        assert.rejects(store.readLab(name), badLab, name)
      )
    );
  });

  it("opening an unknown session returns null", async () => {
    const { store } = await fresh();
    const unknown = `learning_${"0".repeat(32)}`;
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
      (saved) => JSON.stringify({ ...saved, version: 3 }),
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
      const record = await createRecord(store, labs);
      await send(record, "m1", "opening");
      const { id } = record.view();
      await store.close();
      const path = sessionPath(labs, id);
      const text = rewrite(JSON.parse(await readFile(path, "utf8")));
      await writeFile(path, text);
      const next = await openStore(labs, join(labs, "../learning"));
      stores.push(next);
      await assert.rejects(
        next.open(id),
        (error) =>
          error instanceof RecordFileError && message.test(error.message)
      );
      assert.equal(await readFile(path, "utf8"), text);
    });
  }

  for (const field of ["id", "createId"] as const) {
    it(
      "creation retries refuse mismatched saved " +
        field +
        " without adopting or rewriting the record",
      async () => {
        const { labs, store } = await fresh();
        const { id } = (await createRecord(store, labs)).view();
        await store.close();
        const path = sessionPath(labs, id);
        const original = JSON.parse(await readFile(path, "utf8"));
        const text = JSON.stringify({
          ...original,
          [field]: field === "id" ? `learning_${"0".repeat(32)}` : "other",
        });
        await writeFile(path, text);
        const next = await openStore(labs, join(labs, "../learning"));
        stores.push(next);
        const corrupt = (error: unknown) =>
          error instanceof RecordFileError && error.reason === "corrupt-record";
        await assert.rejects(
          next.createLearning({ createId: "create-1", mechanics: "choice" }),
          corrupt
        );
        await assert.rejects(next.open(id), corrupt);
        assert.equal(await readFile(path, "utf8"), text);
      }
    );
  }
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
      const record = await createRecord(store, labs);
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
      const next = await openStore(labs, join(labs, "../learning"));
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
    const record = await createRecord(store, labs);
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
    const { labs, store } = await fresh();
    const record = await createRecord(store, labs);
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
