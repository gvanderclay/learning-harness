import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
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
  doneArgs,
  expectedWebTools,
  historical,
  lab,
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
const privateSentinel = "PRIVATE-ANSWER-KEY-7f3a";
const privateText = /PRIVATE-ANSWER-KEY-7f3a/u;

test("the prober reads allowed learner files", async (t) => {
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
        // Web tools join the shared reading list for every phase (plan §3).
        ...expectedWebTools,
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
  const learning = await historical(sessions, labs, "prober-sources", "choice");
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
  const session = await historical(sessions, labs, "sources", "choice");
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

test("orphaned <lab>/sessions records stay closed to read and grep under an allowed parent; nothing private reaches the model or history", async (t) => {
  const labs = await labsDirectory(t);
  // A lab-first record left on disk: the app no longer opens it, but it may hold answer keys.
  const orphaned = join(labs, lab, "sessions", `${"a".repeat(32)}.json`);
  await mkdir(dirname(orphaned), { recursive: true });
  await writeFile(orphaned, JSON.stringify({ secret: privateSentinel }));
  const notes = join(labs, "notes");
  await mkdir(notes);
  await writeFile(join(notes, "public.md"), "ANSWER-KEY public note\n");
  // Assertions inside a scripted step run in the provider; this flag proves they all passed.
  let checked = false;
  const scripted = faux([
    tool("probe_done", doneArgs),
    fauxAssistantMessage("Starting point saved."),
    tool("read", { path: orphaned }),
    tool("grep", { path: orphaned, pattern: "ANSWER-KEY" }),
    tool("grep", { path: labs, pattern: "ANSWER-KEY" }),
    (context) => {
      const [read, grepFile, grepParent] = context.messages
        .filter((message) => message.role === "toolResult")
        .slice(-3);
      for (const refused of [read, grepFile]) {
        assert.ok(refused?.role === "toolResult" && refused.isError);
        const block = refused.content.find((item) => item.type === "text");
        assert.ok(block?.type === "text");
        assert.match(block.text, protectedLocation);
      }
      assert.ok(grepParent?.role === "toolResult" && !grepParent.isError);
      const found = JSON.stringify(grepParent.content);
      assert.ok(found.includes("public.md"), "the walk searched the parent");
      assert.ok(
        !found.includes(join(lab, "sessions")),
        "the walk skipped the records"
      );
      assert.doesNotMatch(JSON.stringify(context.messages), privateText);
      checked = true;
      return fauxAssistantMessage("Those records are closed to me.");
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
  const session = await historical(
    sessions,
    labs,
    "orphaned-records",
    "choice"
  );
  await send(session, "goal", { kind: "message", text: "Learn caching." });
  await send(session, "records", {
    kind: "message",
    text: "What do the old session files say?",
  });
  assert.equal(scripted.remainingResponses(), 0);
  assert.ok(checked, "the final request saw every tool result");
  const { record } = session.view();
  assert.doesNotMatch(JSON.stringify(record), privateText);
  assert.doesNotMatch(JSON.stringify(history(record)), privateText);
  assert.equal(
    await readFile(orphaned, "utf8"),
    JSON.stringify({ secret: privateSentinel })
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
  const session = await historical(sessions, labs, "no-sources", "choice");
  await send(session, "goal", { kind: "message", text: "Learn caching." });
  await send(session, "list", { kind: "message", text: "Look at my notes." });
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(
    history(session.view().record).some((item) => item.kind === "source-read"),
    false
  );
});
