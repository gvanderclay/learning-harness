import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { FolderFile } from "@learning-harness/sources";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import {
  create,
  doneArgs,
  labsDirectory,
  pending,
  probeArgs,
  promptsDirectory,
  send,
} from "./support.ts";

const tool = (name: string, input: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage(fauxToolCall(name, input), { stopReason: "toolUse" });

const protectedLocation = /protected location/u;
const noAllowedFolders = /no accessible allowed folders/u;

test("the new-learning prober reads allowed learner files; a legacy probe has no file tools", async (t) => {
  const labs = await labsDirectory(t);
  const notes = join(labs, "notes");
  await mkdir(notes);
  await writeFile(join(notes, "roadmap.md"), "Learn caching before queues.\n");
  // The leading system message carries the registry as sent (as teaching.test.ts reads it).
  const toolNames = (context: Context) => {
    const [first] = context.messages;
    return (first?.role === "system" ? (first.toolsAdded ?? []) : []).map(
      ({ name }) => name
    );
  };
  const scripted = faux([
    (context: Context) => {
      assert.deepEqual(toolNames(context), [
        "probe",
        "ask_user_question",
        "read",
        "ls",
        "find",
        "grep",
        "pdf",
        "probe_done",
      ]);
      // A mixed batch: the read runs, the question stays pending and ends the turn.
      return fauxAssistantMessage(
        [
          fauxToolCall("read", { path: join(notes, "roadmap.md") }),
          fauxToolCall("probe", probeArgs),
        ],
        { stopReason: "toolUse" }
      );
    },
    (context: Context) => {
      assert.deepEqual(toolNames(context), [
        "probe",
        "ask_user_question",
        "probe_done",
      ]);
      return fauxAssistantMessage("What is your aim for this lab?");
    },
  ]);
  const folders = join(labs, "allowed.json");
  await writeFile(folders, JSON.stringify({ folders: [labs] }));
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders: new FolderFile(folders), protectedRoots: [] },
  });
  t.after(() => sessions.close());
  const learning = await sessions.createLearning({
    createId: "prober-sources",
    mechanics: "choice",
  });
  await send(learning, "goal", {
    kind: "message",
    text: "Learn what my roadmap at notes/roadmap.md covers.",
  });
  const view = learning.view().record;
  assert.equal(view.phaseEvents.length, 0, "still probing");
  assert.equal(pending(view).length, 1, "the batch's question is pending");
  assert.deepEqual(
    history(view)
      .filter((item) => item.kind === "source-read")
      .map((item) => item.kind === "source-read" && [item.tool, item.text]),
    [["read", "Learn caching before queues.\n"]]
  );
  const legacy = await create(sessions);
  await send(legacy, "legacy", { kind: "message", text: "Ready." });
  assert.equal(scripted.remainingResponses(), 0);
});

test("the teacher reads allowed learner files; history shows exactly what it received, and course records stay closed", async (t) => {
  const labs = await labsDirectory(t);
  const notes = join(labs, "notes");
  await mkdir(notes);
  await writeFile(join(notes, "roadmap.md"), "Learn caching before queues.\n");
  await mkdir(join(labs, ".learning-harness", "sessions"), { recursive: true });
  await writeFile(
    join(labs, ".learning-harness", "sessions", "other.json"),
    "{}"
  );
  const scripted = faux([
    tool("probe_done", doneArgs),
    fauxAssistantMessage("Starting point saved."),
    tool("read", { path: join(notes, "roadmap.md") }),
    tool("read", {
      path: join(labs, ".learning-harness", "sessions", "other.json"),
    }),
    (context) => {
      const results = context.messages.filter(
        (message) =>
          message.role === "toolResult" && message.toolName === "read"
      );
      const [allowed, refused] = results;
      assert.ok(allowed?.role === "toolResult" && !allowed.isError);
      assert.ok(refused?.role === "toolResult" && refused.isError);
      const block = refused.content.find((item) => item.type === "text");
      assert.ok(block?.type === "text");
      assert.match(block.text, protectedLocation);
      return fauxAssistantMessage("Your roadmap puts caching first.");
    },
  ]);
  const folders = join(labs, "allowed.json");
  await writeFile(folders, JSON.stringify({ folders: [labs] }));
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders: new FolderFile(folders), protectedRoots: [] },
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "sources",
    mechanics: "choice",
  });
  await send(session, "goal", { kind: "message", text: "Learn caching." });
  await send(session, "roadmap", {
    kind: "message",
    text: "What does my roadmap say?",
  });
  assert.equal(scripted.remainingResponses(), 0);
  const reads = history(session.view().record).filter(
    (item) => item.kind === "source-read"
  );
  assert.deepEqual(
    reads.map(({ kind, target, text, tool: name }) => ({
      kind,
      target,
      text,
      tool: name,
    })),
    [
      {
        kind: "source-read",
        target: join(notes, "roadmap.md"),
        text: "Learn caching before queues.\n",
        tool: "read",
      },
    ]
  );
});

test("without a saved folder list the teacher's file tools exist but read nothing", async (t) => {
  const labs = await labsDirectory(t);
  const scripted = faux([
    tool("probe_done", doneArgs),
    fauxAssistantMessage("Starting point saved."),
    tool("ls", {}),
    (context) => {
      const listed = context.messages.findLast(
        (message) => message.role === "toolResult" && message.toolName === "ls"
      );
      assert.ok(listed?.role === "toolResult" && listed.isError);
      const block = listed.content.find((item) => item.type === "text");
      assert.ok(block?.type === "text");
      assert.match(block.text, noAllowedFolders);
      return fauxAssistantMessage("Please add the folder in Settings.");
    },
  ]);
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => sessions.close());
  assert.deepEqual(await sessions.sources.folders.read(), {
    folders: [],
    ok: true,
  });
  const session = await sessions.createLearning({
    createId: "no-sources",
    mechanics: "choice",
  });
  await send(session, "goal", { kind: "message", text: "Learn caching." });
  await send(session, "list", { kind: "message", text: "Look at my notes." });
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(
    history(session.view().record).some((item) => item.kind === "source-read"),
    false
  );
});
