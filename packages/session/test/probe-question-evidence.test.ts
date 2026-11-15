import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Context, JsonObject } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import {
  completionCatalog,
  savedPreparations,
  savedReceipts,
} from "@learning-harness/record";
import { answeredEvidenceReferences } from "../src/compaction-evidence.ts";
import { compactionState } from "../src/compaction-state.ts";
import { history } from "../src/history.ts";
import {
  parseCheckPacket,
  receiptFrom,
  refusalTexts,
  sourceFolder,
  startProbe,
} from "./helpers/probe.ts";
import { pending, promptsDirectory, send, startSessions } from "./support.ts";

const use = { stopReason: "toolUse" } as const;
const goal = "Understand shared work and its failure cleanup.";
const initial =
  "Single-flight shares one in-flight read among concurrent callers.";
const further =
  "Remove a rejected promise from the in-flight map so the next caller can retry.";
const question = {
  correctAnswer: "share",
  explanation: "Concurrent callers share one in-flight read.",
  options: [
    { label: "Share work", value: "share" },
    { label: "Duplicate work", value: "duplicate" },
  ],
  question: "What happens to concurrent misses?",
};
function call(name: string, args: JsonObject) {
  return fauxAssistantMessage(fauxToolCall(name, args), use);
}
function check(evidence?: JsonObject["evidence"]) {
  return call("probe_question_check", {
    ...question,
    briefId: "current",
    criterionId: "c1",
    targetRevision: 1,
    tool: "probe",
    ...(evidence === undefined ? {} : { evidence }),
  });
}
function prepare() {
  return call("probe_prepare", {
    action: "commit",
    brief: {
      anchors: ["l1"],
      coverage: {},
      criteria: [
        {
          ability: "Explain shared work and failure cleanup",
          evidence: [{ handle: "s1", lineEnd: 1, lineStart: 1 }],
          expectation:
            "Trace concurrent misses and retry after a failed shared read",
          id: "c1",
          mode: "sourced",
        },
      ],
      goal,
    },
    predecessor: null,
    targetRevision: 1,
  });
}
function accept(context: Context) {
  const system = String(context.messages[0]?.content);
  for (const rule of [
    "the expectation illustrates evidence, not a question template",
    "including ones that state the mechanism and ask for reasoning",
    "reject for fit only when the question tests a different ability or subject",
    "reject or mark uncertain when the exact question or its private key is not supported",
  ]) {
    assert.ok(system.includes(rule), rule);
  }
  const message = context.messages.at(-1);
  assert.equal(typeof message?.content, "string");
  const packet = parseCheckPacket(String(message?.content));
  assert.equal(
    packet.criterion.expectation,
    "Trace concurrent misses and retry after a failed shared read"
  );
  return fauxAssistantMessage(
    JSON.stringify({
      reason: "Fixture support",
      support: [1],
      verdict: "accept",
    })
  );
}
function pose(context: Context) {
  return call("probe", { ...question, supportReceipt: receiptFrom(context) });
}

test("new local passages under the same brief survive pose, answer counting, history and cold reopen", async (t) => {
  const sources = await sourceFolder(t, {
    "advanced.md": further,
    "intro.md": initial,
  });
  const started = await startProbe(t, {
    responses: [
      call("read", { path: join(sources, "intro.md") }),
      prepare(),
      check(),
      accept,
      pose,
      call("read", { path: join(sources, "advanced.md") }),
      check([1, { handle: "s2", lineEnd: 1, lineStart: 1 }]),
      (context: Context) => {
        const packet = parseCheckPacket(
          String(context.messages.at(-1)?.content)
        );
        assert.deepEqual(
          packet.support.map((item) => item.quote),
          [initial, further]
        );
        return accept(context);
      },
      pose,
      check([{ handle: "s2", lineEnd: 1, lineStart: 1 }]),
      accept,
      pose,
      call("probe_done", {
        assessment: {
          forLearner: "Start with failure cleanup.",
          strands: [
            { assessment: "Floor and ceiling measured", strand: "Shared work" },
          ],
        },
        completion: {
          briefId: "current",
          kind: "complete",
          omittedCriteria: [],
          strands: [
            {
              ceiling: ["q3"],
              criterionId: "c1",
              floor: ["q1", "q2"],
              strandIndex: 0,
            },
          ],
          targetRevision: 1,
          version: 1,
        },
      }),
      fauxAssistantMessage("Your starting point is saved."),
      call("ask_user_question", {
        options: [{ label: "Yes" }, { label: "Revise" }],
        question: "Use this route?",
      }),
    ],
    sources,
  });
  const session = await started.sessions.createLearning({
    createId: "question-evidence",
    mechanics: "choice",
  });
  await send(session, "goal", { kind: "message", text: goal });
  const [brief] = savedPreparations(session.view().record.entries);
  assert.ok(brief);
  for (const [index, value] of ["share", "share", "duplicate"].entries()) {
    const [id] = pending(session.view().record);
    assert.ok(id);
    // biome-ignore lint/performance/noAwaitInLoops: the next diagnostic depends on this saved answer.
    await send(session, `answer-${index}`, {
      answer: { confidence: 90, kind: "submit", values: [value] },
      kind: "answer",
      question: id,
    });
  }
  const { record } = session.view();
  assert.deepEqual(savedPreparations(record.entries), [brief]);
  assert.equal(
    record.phaseEvents.length,
    1,
    JSON.stringify(
      record.entries.filter(
        (entry) =>
          entry.kind === "tool" && entry.message.toolName === "probe_done"
      )
    )
  );
  assert.equal(record.phaseEvents[0]?.completion?.kind, "complete");
  assert.ok(
    completionCatalog(record.entries).some((line) =>
      line.includes('"floor":["q1","q2"]')
    )
  );
  assert.ok(
    completionCatalog(record.entries).some((line) =>
      line.includes('"ceiling":["q3"]')
    )
  );
  const receipts = savedReceipts(record.entries);
  assert.equal(receipts.length, 3);
  assert.ok(receipts.every((receipt) => receipt.briefId === brief.id));
  const newEvidenceId = receipts[1]?.evidenceView?.sources[1]?.evidenceIds[0];
  assert.ok(newEvidenceId);
  assert.ok(
    !brief.criteria[0]?.evidence.some((item) => item.id === newEvidenceId)
  );
  assert.ok(
    !JSON.stringify(history(record)).includes(newEvidenceId),
    "private checker identities stay out of public history"
  );
  const extra = answeredEvidenceReferences(record);
  assert.equal(extra.omitted, 0);
  assert.equal(extra.unavailableChecks, 0);
  assert.deepEqual(
    extra.references,
    [
      {
        end: further.length,
        handle: "s2",
        kind: "text",
        lineEnd: 1,
        lineStart: 1,
        path: join(sources, "advanced.md"),
        snapshotHash: receipts[1]?.evidenceView?.sources[1]?.evidenceIds[0]
          ?.split(":")
          .at(-1),
        start: 0,
      },
    ],
    "the same extra passage from two answered checks is retained once"
  );
  assert.ok(
    !JSON.stringify(extra).includes(further),
    "references contain no passage text"
  );
  assert.ok(
    !JSON.stringify(extra).includes(initial),
    "brief support is not duplicated"
  );
  const compact = compactionState(record);
  assert.ok(compact.includes("q2"));
  assert.ok(compact.includes('"answeredEvidence":'));
  assert.ok(
    Buffer.byteLength(compact, "utf8") < 16_384,
    "small answered evidence stays small"
  );
  const path = join(
    started.labs,
    ".learning-harness",
    "sessions",
    `${session.id}.json`
  );
  const bytes = await readFile(path, "utf8");
  await started.sessions.close();
  const cold = await startSessions({
    labsDirectory: started.labs,
    models: faux([]).runtime,
    promptsDirectory,
    sources: { folders: started.folders, protectedRoots: [] },
  });
  t.after(() => cold.close());
  const reopened = (await cold.open(session.id)).view().record;
  assert.deepEqual(reopened.entries, record.entries);
  assert.deepEqual(answeredEvidenceReferences(reopened), extra);
  assert.deepEqual(
    completionCatalog(reopened.entries),
    completionCatalog(record.entries)
  );
  assert.equal(await readFile(path, "utf8"), bytes);
});

test("new support still refuses discovery, unread, same-batch and out-of-grant refs and the per-check cap", async (t) => {
  const sources = await sourceFolder(t, {
    "advanced.md": further,
    "intro.md": initial,
  });
  let started: Awaited<ReturnType<typeof startProbe>>;
  started = await startProbe(t, {
    responses: [
      call("read", { path: join(sources, "intro.md") }),
      prepare(),
      call("find", { pattern: "*" }),
      check([{ handle: "d1", quote: "a filename is not support" }]),
      check([{ handle: "s2", lineEnd: 1, lineStart: 1 }]),
      fauxAssistantMessage(
        [
          fauxToolCall("read", { path: join(sources, "advanced.md") }),
          fauxToolCall("probe_question_check", {
            ...question,
            briefId: "current",
            criterionId: "c1",
            evidence: [{ handle: "s2", lineEnd: 1, lineStart: 1 }],
            targetRevision: 1,
            tool: "probe",
          }),
        ],
        use
      ),
      async () => {
        await started.folders.write({ folders: [] });
        return check([{ handle: "s2", lineEnd: 1, lineStart: 1 }]);
      },
      check(
        Array.from({ length: 7 }, () => ({
          handle: "s2",
          lineEnd: 1,
          lineStart: 1,
        }))
      ),
      call("ask_user_question", {
        options: [{ label: "Yes" }, { label: "No" }],
        question: "Pause?",
      }),
    ],
    sources,
  });
  const session = await started.sessions.createLearning({
    createId: "negative-evidence",
    mechanics: "choice",
  });
  await send(session, "goal", { kind: "message", text: goal });
  const { record } = session.view();
  const refusals = refusalTexts(record, "probe_question_check");
  assert.equal(refusals.length, 5);
  for (const message of [
    "discovery",
    "names no saved result",
    "outside the current allowed folders",
    "At most 6",
  ]) {
    assert.ok(
      refusals.some((text) => text.includes(message)),
      refusals.join("\n")
    );
  }
  assert.equal(
    savedReceipts(record.entries).length,
    0,
    "no rejected selection reaches the checker"
  );
});
