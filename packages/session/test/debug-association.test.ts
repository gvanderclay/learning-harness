import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { debugSession } from "../src/debug-timeline.ts";
import { Sessions } from "../src/index.ts";
import {
  askArgs,
  historical,
  labsDirectory,
  promptsDirectory,
  send,
} from "./support.ts";

test("foreground associations require a complete consistent capture sequence, never a surviving suffix or conflicting equal counts", async (t) => {
  const labs = await labsDirectory(t);
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/capture-association-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: faux([
      fauxAssistantMessage(fauxToolCall("ls", {}), { stopReason: "toolUse" }),
      fauxAssistantMessage(fauxToolCall("ls", {}), { stopReason: "toolUse" }),
      // A card ends the run: a tool-less reply right after a tool result would be nudged
      // (stall.ts).
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
        stopReason: "toolUse",
      }),
    ]).runtime,
    pdf: {
      modelDirectory: join(root, "models"),
      storeDirectory: join(root, "store"),
    },
    promptsDirectory,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "captures", "choice");
  await send(session, "goal", { kind: "message", text: "test" });
  const responses = session
    .view()
    .record.entries.filter((e) => e.kind === "assistant");
  assert.equal(responses.length, 3);
  const [first] = responses;
  assert.ok(first);
  const { turn } = first;
  const directory = join(root, "captures", session.id);
  await mkdir(directory, { recursive: true });
  const full = ["f1", "f2", "f3"];
  const cases = [
    { expected: full, name: "complete normal", payloads: full, starts: full },
    {
      expected: full,
      name: "missing first start, independently complete payloads",
      payloads: full,
      starts: ["f2", "f3"],
    },
    {
      expected: full,
      name: "missing middle start, independently complete payloads",
      payloads: full,
      starts: ["f1", "f3"],
    },
    {
      expected: full,
      name: "missing first payload with complete starts",
      payloads: ["f2", "f3"],
      starts: full,
    },
    {
      expected: full,
      name: "missing middle payload with complete starts",
      payloads: ["f1", "f3"],
      starts: full,
    },
    {
      expected: full,
      name: "only payloads complete",
      payloads: full,
      starts: [],
    },
    {
      expected: full,
      name: "only starts complete",
      payloads: [],
      starts: full,
    },
    {
      expected: [],
      name: "both streams are surviving suffixes",
      payloads: ["f2", "f3"],
      starts: ["f2", "f3"],
    },
    {
      expected: [],
      name: "both streams capped prefixes",
      payloads: ["f1", "f2"],
      starts: ["f1", "f2"],
    },
    {
      expected: [],
      name: "both streams different incomplete fragments",
      payloads: ["f1", "f3"],
      starts: ["f2", "f3"],
    },
    {
      expected: [],
      name: "equal counts conflicting order",
      payloads: full,
      starts: ["f1", "f3", "f2"],
    },
    {
      expected: [],
      name: "equal counts conflicting identities",
      payloads: full,
      starts: ["f1", "f2", "other"],
    },
    {
      expected: [],
      name: "complete payloads cannot override unknown partial start",
      payloads: full,
      starts: ["f2", "other"],
    },
    {
      expected: [],
      name: "complete starts cannot override unknown partial payload",
      payloads: ["f2", "other"],
      starts: full,
    },
    {
      expected: [],
      name: "duplicated starts not a complete sequence",
      payloads: full,
      starts: ["f1", "f1", "f3"],
    },
    { expected: [], name: "no captures", payloads: [], starts: [] },
  ];
  for (const scenario of cases) {
    // biome-ignore lint/performance/noAwaitInLoops: scenarios replace the same private fixture captures and must not race.
    await t.test(scenario.name, async () => {
      const rows = (ids: string[], markers: boolean) =>
        ids.flatMap((request, index) => [
          {
            ctx: "prober",
            request,
            t: index * 10,
            turn,
            ...(markers ? { note: "request start" } : { payload: {} }),
          },
          {
            ctx: "pdf-reader",
            request: `reader-${index}`,
            t: index * 10 + 1,
            turn,
            ...(markers ? { note: "request start" } : { payload: {} }),
          },
        ]);
      await Promise.all([
        writeFile(
          join(directory, "requests.jsonl"),
          rows(scenario.payloads, false)
            .map((row) => JSON.stringify(row))
            .join("\n")
        ),
        writeFile(
          join(directory, "events.jsonl"),
          [...rows(scenario.starts, true), { note: "capture truncated" }]
            .map((row) => JSON.stringify(row))
            .join("\n")
        ),
      ]);
      const timeline = await debugSession({
        capturesDirectory: join(root, "captures"),
        labsDirectory: labs,
        target: join(labs, ".learning-harness/sessions", `${session.id}.json`),
      });
      for (const [index, response] of responses.entries()) {
        const expected =
          scenario.expected[index] ??
          "unavailable (capture incomplete or inconsistent)";
        assert.ok(
          timeline.includes(
            `Foreground request association: ${expected}\n\n### Response ${response.id}`
          ),
          `${scenario.name}/${response.id}`
        );
      }
      assert.ok(!timeline.includes("Foreground request association: reader-"));
    });
  }
});
