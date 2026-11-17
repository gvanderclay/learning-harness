import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { getCurrentTools } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { memoryFolders } from "@learning-harness/sources";
import { debugSession } from "../src/debug-timeline.ts";
import { history } from "../src/history.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";
import {
  askArgs,
  historical,
  labsDirectory,
  promptsDirectory,
  send,
  startSessions,
} from "./support.ts";

const settings = /Settings → PDF search by meaning/u;
const complete = /PDF reading complete/u;
const privatePayload = /"type":"image"|"rawText"|PDF reading specialist/u;
const failed = /PDF failed:/u;
const protectedLocation = /protected location/u;

test("nested reader uses the session stream and saves exact delivery, checked quote and separate usage; reopen is inert", async (t) => {
  const labs = await labsDirectory(t);
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/pdf-session-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const path = join(labs, "source.pdf");
  await writeFile(
    path,
    tinyPdf([{ runs: [{ text: "Synthetic source evidence.", x: 72, y: 700 }] }])
  );
  const call = (name: string, args: Record<string, string>) =>
    fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
  const scripted = faux([
    (context) => {
      assert.ok(
        getCurrentTools(context.messages).some((tool) => tool.name === "pdf")
      );
      return call("pdf", { path, question: "What is the evidence?" });
    },
    call("pdf_search_meaning", { query: "evidence" }),
    (context) => {
      const error = context.messages.findLast((m) => m.role === "toolResult");
      assert.match(JSON.stringify(error), settings);
      return call("pdf_extract", { pages: "1" });
    },
    fauxAssistantMessage(
      'Evidence (p. 1).\n\n```pdf-quotes\n[{"page":1,"quote":"Synthetic source evidence."}]\n```\nPages consulted: 1'
    ),
    (context) => {
      const result = context.messages.findLast((m) => m.role === "toolResult");
      assert.equal(result?.role, "toolResult");
      assert.match(JSON.stringify(result), complete);
      // A card ends the run: a tool-less reply right after a tool result would be nudged
      // (stall.ts).
      return fauxAssistantMessage(
        [
          fauxText("The source is synthetic."),
          fauxToolCall("ask_user_question", askArgs),
        ],
        { stopReason: "toolUse" }
      );
    },
  ]);
  const seen: string[] = [];
  const models = {
    ...scripted.runtime,
    stream: (...args: Parameters<typeof scripted.runtime.stream>) => {
      assert.equal(args[0], scripted.runtime.model);
      assert.ok(args[2]?.signal);
      seen.push(args[2]?.sessionId ?? "");
      return Promise.resolve(scripted.runtime.stream(...args));
    },
  };
  let manager = await startSessions({
    labsDirectory: labs,
    models,
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    promptsDirectory,
  });
  await manager.sources.folders.write({ folders: [labs] });
  const session = await historical(manager, labs, "pdf", "choice");
  await send(session, "goal", { kind: "message", text: "Read the PDF." });
  assert.equal(scripted.remainingResponses(), 0);
  const view = session.view().record;
  const entry = view.entries.find(
    (e) => e.kind === "tool" && e.message.toolName === "pdf"
  );
  assert.ok(entry?.kind === "tool");
  const details = entry.message.details as {
    pdf: { calls: unknown[]; result: { quotes: { status: string }[] } };
    source: { text: string };
  };
  assert.equal(details.pdf.calls.length, 3);
  assert.equal(details.pdf.result.quotes[0]?.status, "verified");
  assert.equal(
    Object.hasOwn(details.pdf.calls[0] as object, "reasoning"),
    false
  );
  const items = history(view).filter((item) => item.kind === "source-read");
  assert.equal(items.length, 1);
  assert.equal(items[0]?.text, details.source.text);
  assert.equal(
    new Set(seen).size,
    2,
    "isolated reader session ID, same runtime"
  );
  const saved = await readFile(
    join(labs, ".learning-harness/sessions", `${session.id}.json`),
    "utf8"
  );
  assert.doesNotMatch(saved, privatePayload);
  // Explicit fake captures interleave nested and foreground requests in the same turn.
  const assistant = view.entries.filter((e) => e.kind === "assistant");
  const [first] = assistant;
  assert.ok(first);
  const { turn } = first;
  const captures = join(privateRoot, "captures");
  await mkdir(join(captures, session.id), { recursive: true });
  const requests = [
    { ctx: "prober", request: "f1", t: 100 },
    {
      ctx: "pdf-reader",
      request: "r1",
      t: 1_000_000,
      toolCall: entry.message.toolCallId,
    },
    {
      ctx: "pdf-reader",
      request: "r2",
      t: 1_000_001,
      toolCall: entry.message.toolCallId,
    },
    { ctx: "prober", request: "f2", t: 200 },
  ].map((row) => ({ ...row, payload: {}, turn }));
  await writeFile(
    join(captures, session.id, "requests.jsonl"),
    requests.map((row) => JSON.stringify(row)).join("\n")
  );
  const timeline = await debugSession({
    capturesDirectory: captures,
    labsDirectory: labs,
    target: join(labs, ".learning-harness/sessions", `${session.id}.json`),
  });
  assert.ok(timeline.includes("Foreground request association: f2"));
  assert.ok(timeline.includes("PDF reader usage"));
  assert.ok(
    timeline.includes(
      `Foreground request association: f2\n\n### Response ${assistant.at(-1)?.id}`
    )
  );
  await writeFile(
    join(captures, session.id, "requests.jsonl"),
    requests
      .slice(1)
      .map((row) => JSON.stringify(row))
      .join("\n")
  );
  await writeFile(
    join(captures, session.id, "events.jsonl"),
    [
      { ctx: "prober", note: "request start", request: "f1", t: 99, turn },
      { ctx: "pdf-reader", note: "request start", request: "r1", t: 101, turn },
      { ctx: "prober", note: "request start", request: "f2", t: 199, turn },
      { note: "capture truncated" },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n")
  );
  const capped = await debugSession({
    capturesDirectory: captures,
    labsDirectory: labs,
    target: join(labs, ".learning-harness/sessions", `${session.id}.json`),
  });
  assert.ok(
    capped.includes(
      `Foreground request association: f2\n\n### Response ${assistant.at(-1)?.id}`
    )
  );
  await rm(join(captures, session.id, "events.jsonl"));
  const incomplete = await debugSession({
    capturesDirectory: captures,
    labsDirectory: labs,
    target: join(labs, ".learning-harness/sessions", `${session.id}.json`),
  });
  assert.ok(incomplete.includes("Foreground request association: unavailable"));
  assert.ok(timeline.includes(`Owning tool call: ${entry.message.toolCallId}`));
  await manager.close();
  manager = await startSessions({
    labsDirectory: labs,
    models,
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    promptsDirectory,
  });
  t.after(() => manager.close());
  const restored = await manager.open(session.id);
  assert.deepEqual(history(restored.view().record), history(view));
  assert.equal(seen.length, 5);
});

test("denied PDF is an inspectable failed delivery, zero nested model calls", async (t) => {
  const labs = await labsDirectory(t);
  const scripted = faux([
    fauxAssistantMessage(
      fauxToolCall("pdf", { path: join(labs, "denied.pdf"), question: "read" }),
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("Please allow the folder."),
  ]);
  const manager = await startSessions({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
  });
  t.after(() => manager.close());
  const session = await historical(manager, labs, "denied", "choice");
  await send(session, "goal", { kind: "message", text: "Read." });
  assert.equal(scripted.remainingResponses(), 0);
  const result = session.view().record.entries.find((e) => e.kind === "tool");
  assert.ok(result?.kind === "tool" && result.message.isError);
  assert.match(
    history(session.view().record).find((item) => item.kind === "source-read")
      ?.text ?? "",
    failed
  );
});

test("the pdf tool refuses a learning-folder PDF before any nested reader request and delivers a sibling", async (t) => {
  const labs = await labsDirectory(t);
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/pdf-learning-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const allowed = join(privateRoot, "allowed");
  const learning = join(allowed, "learning");
  await mkdir(join(learning, "lessons"), { recursive: true });
  await mkdir(join(allowed, "notes"), { recursive: true });
  await writeFile(
    join(learning, "lessons/keys.pdf"),
    tinyPdf([{ runs: [{ text: "PRIVATE KEY", x: 72, y: 700 }] }])
  );
  const sibling = join(allowed, "notes/sibling.pdf");
  await writeFile(
    sibling,
    tinyPdf([{ runs: [{ text: "Sibling PDF", x: 72, y: 700 }] }])
  );
  const call = (name: string, args: Record<string, string>) =>
    fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
  const reader = faux([
    call("pdf_extract", { pages: "1" }),
    fauxAssistantMessage(
      'Sibling evidence (p. 1).\n\n```pdf-quotes\n[{"page":1,"quote":"Sibling PDF"}]\n```\nPages consulted: 1'
    ),
  ]);
  const foreground = faux([
    call("pdf", {
      path: join(learning, "lessons/keys.pdf"),
      question: "What is the key?",
    }),
    (context) => {
      const refused = context.messages.findLast(
        (message) => message.role === "toolResult"
      );
      assert.ok(refused?.role === "toolResult");
      assert.equal(refused.isError, true);
      assert.match(JSON.stringify(refused), protectedLocation);
      // The refusal happens before the reader's runtime is asked for anything.
      assert.equal(reader.remainingResponses(), 2);
      return call("pdf", {
        path: sibling,
        question: "What does the sibling say?",
      });
    },
    (context) => {
      const delivered = context.messages.findLast(
        (message) => message.role === "toolResult"
      );
      assert.ok(delivered?.role === "toolResult");
      assert.equal(delivered.isError, false);
      assert.match(JSON.stringify(delivered), complete);
      assert.ok(JSON.stringify(delivered).includes("sibling.pdf"));
      assert.ok(JSON.stringify(delivered).includes("Sibling evidence"));
      assert.equal(reader.remainingResponses(), 0);
      return fauxAssistantMessage(
        [
          fauxText("The sibling is synthetic."),
          fauxToolCall("ask_user_question", askArgs),
        ],
        { stopReason: "toolUse" }
      );
    },
  ]);
  const manager = await startSessions({
    labsDirectory: labs,
    learningDirectory: learning,
    models: () =>
      Promise.resolve({
        checker: foreground.runtime,
        reading: reader.runtime,
        tutor: foreground.runtime,
      }),
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    promptsDirectory,
    sources: { folders: memoryFolders(), protectedRoots: [] },
  });
  t.after(() => manager.close());
  await manager.sources.folders.write({ folders: [allowed] });
  const session = await historical(manager, labs, "learning-pdf", "choice");
  await send(session, "goal", { kind: "message", text: "Read the PDFs." });
  assert.equal(foreground.remainingResponses(), 0);
  assert.equal(reader.remainingResponses(), 0);
});
