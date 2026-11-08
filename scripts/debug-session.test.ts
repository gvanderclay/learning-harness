import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  fauxAssistantMessage,
  fauxText,
  fauxThinking,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { Sessions } from "@learning-harness/session";
import { debugSessionCommand } from "./debug-session.ts";
import { settlePreviewCommand } from "./faux-preview.ts";

const exec = promisify(execFile);
test("timeline CLI merges a faux paused turn with request settings and notable raw events; record alone works", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-timeline-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const labs = join(root, "labs");
  const captures = join(root, "captures");
  await mkdir(labs);
  const models = faux([
    async (_context, options, _state, model) => {
      await options?.onPayload?.(
        {
          include: ["reasoning.encrypted_content"],
          input: [{ content: "Explain caches", role: "user" }],
          instructions: "PRIVATE SYSTEM",
          model: model.id,
          reasoning: { effort: "medium", summary: "auto" },
          tools: [{ name: "probe", type: "function" }],
        },
        model
      );
      await options?.onProviderStreamEvent?.(
        {
          item: { summary: [{ text: "Brief summary" }], type: "reasoning" },
          type: "response.output_item.done",
        },
        model
      );
      await options?.onProviderStreamEvent?.(
        {
          response: {
            incomplete_details: { reason: "max_output_tokens" },
            instructions: "PRIVATE SYSTEM",
            status: "incomplete",
          },
          type: "response.completed",
        },
        model
      );
      await options?.onProviderStreamEvent?.(
        { response: { status: "completed" }, type: "response.done" },
        model
      );
      const reply = fauxAssistantMessage([
        fauxThinking("Brief summary"),
        fauxText("This session has been paused."),
      ]);
      return {
        ...reply,
        rawStopReason: "provider-stop",
      };
    },
  ]).runtime;
  const sessions = await Sessions.start({
    debugCaptureDirectory: captures,
    labsDirectory: labs,
    models,
    promptsDirectory: join(import.meta.dirname, "../packages/phases/prompts"),
  });
  t.after(() => sessions.close());
  const session = await sessions.createLearning({
    createId: "timeline",
    mechanics: "choice",
  });
  await settlePreviewCommand(session, {
    kind: "message",
    text: "Explain caches",
  });
  const record = join(labs, ".learning-harness/sessions", `${session.id}.json`);
  assert.ok(
    (await readFile(record, "utf8")).includes("This session has been paused.")
  );
  // Faux recomputes usage; seed diagnostic-only returned usage in this disposable record
  // to exercise fields a real reasoning provider can save without any live request.
  const saved = JSON.parse(await readFile(record, "utf8"));
  const assistant = saved.entries.find(
    (entry: { kind: string }) => entry.kind === "assistant"
  );
  // Pi timestamps assistant messages at request start, which can precede onPayload.
  assistant.message.timestamp = Date.now() - 1000;
  assistant.message.durationMs = 1100;
  assistant.message.usage = {
    ...assistant.message.usage,
    cacheRead: 512,
    output: 10,
    reasoning: 0,
  };
  await writeFile(record, JSON.stringify(saved));
  const args = [session.id, "--labs", labs, "--captures", captures];
  const result = await debugSessionCommand(args);
  for (const text of [
    session.id,
    "prober",
    "medium",
    "sha256",
    "14",
    "probe",
    "message count: 1",
    "This session has been paused.",
    "Brief summary",
    "cacheRead",
    "512",
    "reasoning",
    "provider-stop",
    "response.completed",
    "response.done",
    "incomplete_details",
    "max_output_tokens",
    "reasoning.encrypted_content",
  ]) {
    assert.ok(result.includes(text), `Missing ${text}: ${result}`);
  }
  assert.ok(
    result.indexOf("### Request") < result.indexOf("### Response"),
    "request summary must precede its response even when Pi stores request-start time"
  );
  assert.ok(result.includes('"reasoning":0'));
  assert.ok(result.includes('"output":10'));
  assert.ok(!result.includes("PRIVATE SYSTEM"));
  assert.ok(
    (await debugSessionCommand([...args, "--full-system"])).includes(
      "PRIVATE SYSTEM"
    )
  );
  const { stdout } = await exec(process.execPath, [
    join(import.meta.dirname, "debug-session.ts"),
    record,
    "--captures",
    captures,
  ]);
  assert.equal(stdout, `${result}\n`);
  await rm(captures, { recursive: true });
  const alone = await debugSessionCommand([record, "--captures", captures]);
  assert.ok(alone.includes("Captures missing"));
  assert.ok(alone.includes("This session has been paused."));
  // A crash can leave a partial JSONL tail; valid earlier rows remain readable.
  await mkdir(join(captures, session.id), { recursive: true });
  await writeFile(
    join(captures, session.id, "events.jsonl"),
    '{"note":"capture truncated"}\n{"partial":'
  );
  const partial = await debugSessionCommand([record, "--captures", captures]);
  assert.ok(partial.includes("capture truncated"));
  assert.ok(partial.includes("unreadable JSONL"));
});
