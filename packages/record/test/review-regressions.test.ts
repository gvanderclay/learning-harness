import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { it } from "node:test";
import { decodeFile } from "../src/file.ts";
import { openStore } from "../src/index.ts";
import {
  assistant,
  createRecord,
  end,
  lab,
  labsDirectory,
  removeLabs,
  send,
  sessionPath,
} from "./support.ts";

it("closing a store must fence creates before releasing its lease", async () => {
  const labs = await labsDirectory();
  const store = await openStore(labs);
  const { promise: material, resolve: release } =
    Promise.withResolvers<string>();
  let child: ReturnType<typeof spawn> | undefined;
  try {
    await createRecord(store);
    const closing = store.close();
    const creating = store.create({
      createId: "late",
      initialMaterial: () => material,
      lab,
      mechanics: "choice",
    });
    // Attach a rejection handler immediately: refusing this operation is permitted.
    const created = creating.then(
      (record) => ({ kind: "created" as const, record }),
      (error: unknown) => ({ error, kind: "refused" as const })
    );
    await closing;
    child = spawn(
      process.execPath,
      [join(import.meta.dirname, "hold-store.ts"), labs],
      {
        stdio: ["ignore", "pipe", "inherit"],
      }
    );
    assert.ok(child.stdout);
    const lines = createInterface({ input: child.stdout });
    const [line] = await once(lines, "line");
    assert.equal(line, "held");
    release("lab");
    const outcome = await created;
    if (outcome.kind === "refused") {
      return;
    }
    const turn = await send(
      outcome.record,
      "old-owner",
      "old owner still writes"
    );
    const disk = decodeFile(
      JSON.parse(
        await readFile(sessionPath(labs, outcome.record.view().id), "utf8")
      )
    );
    console.log(
      JSON.stringify({
        case: "close-race",
        closedStoreCommitTurn: turn,
        createAfterClose: outcome.kind,
        newBackendLease: line,
        savedOldOwnerInput: disk.entries.at(-1)?.id,
      })
    );
    assert.fail(
      "the closed store created a writable handle while another store held the lease"
    );
  } finally {
    release("lab");
    await store.close();
    if (child) {
      const exited = once(child, "exit");
      child.kill("SIGKILL");
      await exited;
    }
    await removeLabs(labs);
  }
});

it("retaining an assistant message must not let memory run ahead of disk", async () => {
  const labs = await labsDirectory();
  const store = await openStore(labs);
  try {
    const record = await createRecord(store);
    const turn = await send(record, "m1", "Start");
    const message = assistant("saved text");
    await end(record, turn, "a1", message);
    // AssistantMessage.content is mutable in the public, typed input API.
    message.content.push({ text: "never saved", type: "text" });
    const disk = decodeFile(
      JSON.parse(await readFile(sessionPath(labs, record.view().id), "utf8"))
    );
    const memory = record.view().entries.at(-1);
    const saved = disk.entries.at(-1);
    assert.ok(memory?.kind === "assistant" && saved?.kind === "assistant");
    console.log(
      JSON.stringify({
        case: "message-alias",
        diskBlocks: saved.message.content.length,
        memoryBlocks: memory.message.content.length,
      })
    );
    assert.deepEqual(
      memory.message,
      saved.message,
      "memory must contain only saved state"
    );
  } finally {
    await store.close();
    await removeLabs(labs);
  }
});
