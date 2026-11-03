import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { decodeFile } from "../src/file.ts";
import { openStore } from "../src/index.ts";
import {
  assistant,
  createRecord,
  end,
  labsDirectory,
  removeLabs,
  send,
  sessionPath,
} from "./support.ts";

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
