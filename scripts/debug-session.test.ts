import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  fauxAssistantMessage,
  fauxText,
  fauxThinking,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import {
  answer,
  historical,
  pending,
  probeArgs,
  startSessions,
} from "../packages/session/test/support.ts";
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
  const sessions = await startSessions({
    debugCaptureDirectory: captures,
    labsDirectory: labs,
    models,
    promptsDirectory: join(import.meta.dirname, "../packages/phases/prompts"),
  });
  t.after(() => sessions.close());
  // Explicit pre-feature control: this test exercises the local diagnostics CLI, not the
  // source-grounded gate, so it keeps the historical two-request transcript.
  const session = await historical(sessions, labs, "timeline", "choice");
  await settlePreviewCommand(session, {
    kind: "message",
    text: "Explain caches",
  });
  const record = join(labs, "../learning/lessons", `${session.id}.json`);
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
  const args = [
    session.id,
    "--learning",
    join(labs, "../learning"),
    "--captures",
    captures,
  ];
  const result = await debugSessionCommand(args);
  for (const text of [
    session.id,
    "prober",
    "medium",
    "sha256",
    "14",
    "probe",
    "input items: 1",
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
  assert.ok(result.includes("reasoning: 0"));
  assert.ok(result.includes("output: 10"));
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

test("Responses timeline extracts exact developer prompt and additional tools", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-responses-timeline-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const labs = join(root, "labs");
  const captures = join(root, "captures");
  await mkdir(labs);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: faux([fauxAssistantMessage("Ready")]).runtime,
    promptsDirectory: join(import.meta.dirname, "../packages/phases/prompts"),
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "responses", "choice");
  await settlePreviewCommand(session, {
    kind: "message",
    text: "Explain caches",
  });
  const { record } = session.view();
  const assistant = record.entries.find((entry) => entry.kind === "assistant");
  assert.ok(assistant?.kind === "assistant");
  const prompt = "Exact prompt\nwith ``` fences and no added separator.";
  const payload = {
    input: [
      {
        role: "developer",
        tools: [{ name: "probe" }, { function: { name: "probe_done" } }],
        type: "additional_tools",
      },
      {
        content: [
          { text: prompt.slice(0, 12), type: "input_text" },
          { text: prompt.slice(12), type: "input_text" },
        ],
        role: "developer",
      },
      { content: "Explain caches", role: "user" },
      { content: "Updated developer instruction", role: "developer" },
      { content: "Another developer update", role: "developer" },
      { summary: [], type: "reasoning" },
      { reasoning: { effort: "medium" }, type: "configuration_update" },
    ],
    tools: [{ name: "read", type: "function" }],
  };
  await mkdir(join(captures, session.id), { recursive: true });
  await writeFile(
    join(captures, session.id, "requests.jsonl"),
    `${JSON.stringify({
      ctx: "prober",
      payload,
      request: "one",
      t: assistant.message.timestamp,
      turn: assistant.turn,
    })}\n`
  );
  const args = [
    session.id,
    "--learning",
    join(labs, "../learning"),
    "--captures",
    captures,
  ];
  const result = await debugSessionCommand(args);
  await t.test("exact prompt hash and safely fenced full text", async () => {
    assert.ok(
      result.includes(
        `sha256 ${createHash("sha256").update(prompt).digest("hex")}; length: ${prompt.length} characters.`
      )
    );
    assert.ok(!result.includes(prompt));
    const full = await debugSessionCommand([...args, "--full-system"]);
    assert.ok(full.includes(`\n\n\`\`\`\`\n${prompt}\n\`\`\`\``));
  });
  await t.test(
    "top-level and additional tools, input-item count and later developer updates",
    () => {
      assert.ok(result.includes("Tools: read, probe, probe_done."));
      assert.ok(result.includes("input items: 3."));
      assert.ok(result.includes("+2 later developer updates"));
    }
  );
});

test("compact timeline shows learner inputs before responses and totals reasoning", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lh-compact-timeline-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const labs = join(root, "labs");
  await mkdir(labs);
  const sessions = await startSessions({
    labsDirectory: labs,
    models: faux([
      fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
        stopReason: "toolUse",
      }),
      // Prose straight after the answer stalls the probe: the run saves a hidden nudge and the
      // next card ends it (packages/session/src/stall.ts).
      fauxAssistantMessage("This session has been paused."),
      fauxAssistantMessage(fauxToolCall("probe", probeArgs), {
        stopReason: "toolUse",
      }),
    ]).runtime,
    promptsDirectory: join(import.meta.dirname, "../packages/phases/prompts"),
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "compact", "choice");
  await settlePreviewCommand(session, {
    kind: "message",
    text: "Explain caches with ``` fences",
  });
  const [question] = pending(session.view().record);
  assert.ok(question);
  await settlePreviewCommand(session, answer(question, ["many"]));
  const record = join(labs, "../learning/lessons", `${session.id}.json`);
  const saved = JSON.parse(await readFile(record, "utf8"));
  const assistants = saved.entries.filter(
    (entry: { kind: string }) => entry.kind === "assistant"
  );
  assistants.forEach(
    (
      entry: { message: { usage: object; rawStopReason: string } },
      index: number
    ) => {
      entry.message.usage = {
        ...entry.message.usage,
        cacheRead: 512,
        output: 10,
        reasoning: index === 0 ? 7 : 0,
      };
      entry.message.rawStopReason = "completed";
    }
  );
  await writeFile(record, JSON.stringify(saved));
  const result = await debugSessionCommand([
    record,
    "--captures",
    join(root, "missing"),
  ]);
  assert.ok(
    result.includes("Reasoning tokens total: 7; zero-reasoning requests: 2 / 3")
  );
  assert.ok(
    result.includes(
      "output: 10; reasoning: 0; cacheRead: 512; stopReason: stop; rawStopReason: completed"
    )
  );
  assert.equal(result.split("⚠ SHORT TEXT-ONLY REPLY").length - 1, 1);
  assert.ok(result.indexOf("Learner:") < result.indexOf("### Response"));
  assert.ok(result.includes("Explain caches with ``` fences"));
  const responsePositions = [...result.matchAll(/### Response/gu)].map(
    (match) => match.index
  );
  const answerPosition = result.indexOf("Answer to probe");
  assert.ok(answerPosition > (responsePositions[0] ?? 0));
  assert.ok(answerPosition < (responsePositions[1] ?? 0));
  const nudgePosition = result.indexOf("Input (nudge):");
  assert.ok(nudgePosition > (responsePositions[1] ?? 0));
  assert.ok(nudgePosition < (responsePositions[2] ?? 0));
  assert.ok(!result.slice(nudgePosition).startsWith("Learner:"));
  // Three responses and the nudge fit in 85 lines; dumping either tool call or the usage
  // objects over several lines would pass 100.
  const summarySection = result.slice(
    result.indexOf("## Cache and prefix summary"),
    result.indexOf("## Turn")
  );
  assert.ok(
    result.replace(summarySection, "").split("\n").length < 100,
    "compact output must avoid multiline tool/usage dumps"
  );
  assert.ok(
    summarySection.split("\n").length < 40,
    "cache and prefix summary must stay compact"
  );
});
