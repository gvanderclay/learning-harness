import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { Context, JsonObject } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { CheckReceipt } from "@learning-harness/record";
import { answeredEvidenceReferences } from "../src/compaction-evidence.ts";
import { compactionState } from "../src/compaction-state.ts";
import {
  briefIdFrom,
  receiptFrom,
  sourceFolder,
  startProbe,
} from "./helpers/probe.ts";
import { only, pending, send } from "./support.ts";

const url = "https://example.com/lifecycle";
const passage = "Remove only the promise owned by this cleanup.";
const use = { stopReason: "toolUse" } as const;
function call(name: string, args: JsonObject) {
  return fauxAssistantMessage(fauxToolCall(name, args), use);
}
function prepare(predecessor: string | null) {
  return call("probe_prepare", {
    action: "commit",
    brief: {
      anchors: ["l1"],
      coverage: {},
      criteria: [
        {
          ability: "Trace shared-load cleanup",
          evidence: [
            {
              handle: "w1",
              headings: [{ heading: "Intro", occurrence: 1 }],
              view: "sections",
            },
          ],
          expectation: "Trace the ownership of a shared load's cleanup",
          id: "cleanup",
          mode: "sourced",
        },
      ],
      goal: "Understand shared-load cleanup",
    },
    predecessor,
    targetRevision: 1,
  });
}
function question(index: number) {
  return {
    correctAnswer: "owner",
    explanation: passage,
    options: [
      { label: "Owner", value: "owner" },
      { label: "Any generation", value: "any" },
    ],
    question: `Which promise owns cleanup in case ${index}?`,
  };
}
const pause = () =>
  call("ask_user_question", {
    options: [
      { label: "Continue", value: "continue" },
      { label: "Pause", value: "pause" },
    ],
    question: "Continue?",
  });

for (const longHeadings of [false, true]) {
  test(`answered extra web references are exact, deduplicated and bounded by ${longHeadings ? "bytes" : "count"}`, async (t) => {
    const sources = await sourceFolder(t, {});
    const headings = Array.from(
      { length: 28 },
      (_, index) => `Case ${index}${longHeadings ? "x".repeat(500) : ""}`
    );
    const markdown =
      `# Intro\n\n${passage}\n\n` +
      headings.map((heading) => `# ${heading}\n\n${passage}\n\n`).join("");
    // q1/q2 use the same reference; q3 is skipped. The remaining 26 are distinct.
    const selected = [...headings.slice(0, 1), ...headings];
    const started = await startProbe(t, {
      responses: [
        call("web_fetch", { url }),
        prepare(null),
        ...selected.flatMap((heading, index) => [
          call("probe_question_check", {
            ...question(index),
            briefId: "current",
            criterionId: "cleanup",
            evidence: [
              {
                handle: "w1",
                headings: [{ heading, occurrence: 1 }],
                view: "sections",
              },
            ],
            targetRevision: 1,
            tool: "probe",
          }),
          fauxAssistantMessage(
            JSON.stringify({
              reason: "Fixture support",
              support: [1],
              verdict: "accept",
            })
          ),
          (context: Context) =>
            call("probe", {
              ...question(index),
              supportReceipt: receiptFrom(context),
            }),
        ]),
        pause(),
        (context: Context) => prepare(briefIdFrom(context)),
        pause(),
        call("probe_prepare", {
          action: "reopen",
          anchor: "l1",
          goal: "A different target",
          targetRevision: 1,
        }),
        pause(),
      ],
      sources,
      web: {
        fetch: async () => ({ markdown, title: "Lifecycle", url }),
        search: async () => [],
      },
    });
    const session = await started.sessions.createLearning({
      createId: `bounded-${longHeadings}`,
      mechanics: "choice",
    });
    await send(session, "goal", {
      kind: "message",
      text: "Understand shared-load cleanup",
    });
    assert.deepEqual(
      answeredEvidenceReferences(session.view().record).references,
      [],
      "a pending diagnostic contributes no evidence"
    );
    for (const index of selected.keys()) {
      // biome-ignore lint/performance/noAwaitInLoops: each answered diagnostic enables the next fixture card.
      await send(session, `answer-${index}`, {
        answer:
          index === 2
            ? { kind: "skip" }
            : {
                confidence: 95,
                kind: "submit",
                values: [index === 1 || index === 3 ? "any" : "owner"],
              },
        kind: "answer",
        question: only(pending(session.view().record)),
      });
      if (index < 3) {
        assert.equal(
          answeredEvidenceReferences(session.view().record).references.length,
          1,
          "a wrong answer counts, duplicates merge, and a skipped answer adds nothing"
        );
      }
    }
    const { record } = session.view();
    const extra = answeredEvidenceReferences(record);
    assert.equal(extra.unavailableChecks, 0);
    assert.equal(extra.references.length + extra.omitted, 27);
    assert.ok(extra.references.length <= 24);
    assert.ok(
      Buffer.byteLength(JSON.stringify(extra.references), "utf8") <= 8192
    );
    assert.ok(extra.omitted > 0, "the bound reports omitted references");
    if (longHeadings) {
      assert.ok(
        extra.references.length < 24,
        "long metadata hits the byte bound first"
      );
    } else {
      assert.equal(extra.references.length, 24);
      assert.equal(extra.omitted, 3);
    }
    for (const ref of extra.references) {
      assert.equal(ref.kind, "web-page");
      assert.equal(ref.handle, "w1");
      assert.ok("url" in ref && ref.url === url);
      assert.equal(
        ref.snapshotHash,
        createHash("sha256").update(markdown).digest("hex")
      );
      assert.ok("headings" in ref && ref.headings.length === 1);
    }
    assert.ok(
      !JSON.stringify(extra).includes(passage),
      "no passage text or quote-bearing evidence IDs"
    );
    assert.ok(
      Buffer.byteLength(compactionState(record), "utf8") < 40_000,
      "exact state remains small relative to the 20k-token retained tail"
    );

    const legacy = {
      ...record,
      entries: record.entries.map((entry) => {
        if (entry.kind !== "tool") {
          return entry;
        }
        const details = entry.message.details as
          | { receipt?: CheckReceipt }
          | undefined;
        if (!details?.receipt) {
          return entry;
        }
        const { evidenceView: _evidenceView, ...receipt } = details.receipt;
        return {
          ...entry,
          message: { ...entry.message, details: { ...details, receipt } },
        };
      }),
    };
    const historical = answeredEvidenceReferences(legacy);
    assert.deepEqual(historical.references, []);
    assert.equal(
      historical.unavailableChecks,
      selected.length - 1,
      "historical receipts are not backfilled from authored arguments"
    );

    await send(session, "replace", {
      answer: { kind: "submit", values: ["continue"] },
      kind: "answer",
      question: only(pending(record)),
    });
    assert.deepEqual(
      answeredEvidenceReferences(session.view().record).references,
      [],
      "replaced briefs transfer no references"
    );
    await send(session, "reopen", {
      answer: { kind: "submit", values: ["continue"] },
      kind: "answer",
      question: only(pending(session.view().record)),
    });
    assert.deepEqual(
      answeredEvidenceReferences(session.view().record).references,
      [],
      "reopened targets transfer no references"
    );
    assert.equal(started.scripted.remainingResponses(), 0);
  });
}

test("whole-page references deduplicate widened legacy quotes but keep changed snapshots at the same URL distinct", async (t) => {
  const sources = await sourceFolder(t, {});
  const snapshots = [
    `# Intro\n\n${passage}\n`,
    `# Changed page\n\n${passage}\nFirst snapshot.\n`,
    `# Changed page\n\n${passage}\nSecond snapshot.\n`,
  ];
  let fetches = 0;
  const started = await startProbe(t, {
    responses: [
      call("web_fetch", { url }),
      prepare(null),
      ...[2, 3].flatMap((handle, index) => [
        call("web_fetch", { url }),
        call("probe_question_check", {
          ...question(index),
          briefId: "current",
          criterionId: "cleanup",
          evidence: [{ handle: `w${handle}`, view: "page" }],
          targetRevision: 1,
          tool: "probe",
        }),
        fauxAssistantMessage(
          JSON.stringify({ reason: "Fixture", support: [1], verdict: "accept" })
        ),
        (context: Context) =>
          call("probe", {
            ...question(index),
            supportReceipt: receiptFrom(context),
          }),
      ]),
      ...[true, false].flatMap((legacyQuote, index) => [
        call("probe_question_check", {
          ...question(index + 2),
          briefId: "current",
          criterionId: "cleanup",
          evidence: [
            legacyQuote
              ? { handle: "w3", quote: passage }
              : { handle: "w3", view: "page" },
          ],
          targetRevision: 1,
          tool: "probe",
        }),
        fauxAssistantMessage(
          JSON.stringify({ reason: "Fixture", support: [1], verdict: "accept" })
        ),
        (context: Context) =>
          call("probe", {
            ...question(index + 2),
            supportReceipt: receiptFrom(context),
          }),
      ]),
      pause(),
    ],
    sources,
    web: {
      fetch: () => {
        const markdown = snapshots[fetches];
        fetches += 1;
        assert.ok(markdown);
        return Promise.resolve({ markdown, title: "Lifecycle", url });
      },
      search: async () => [],
    },
  });
  const session = await started.sessions.createLearning({
    createId: "changed-pages",
    mechanics: "choice",
  });
  await send(session, "goal", {
    kind: "message",
    text: "Understand shared-load cleanup",
  });
  for (const index of [0, 1, 2, 3]) {
    // biome-ignore lint/performance/noAwaitInLoops: snapshots and subsequent check variants follow saved answers.
    await send(session, `answer-${index}`, {
      answer: {
        confidence: 95,
        kind: "submit",
        values: [index ? "any" : "owner"],
      },
      kind: "answer",
      question: only(pending(session.view().record)),
    });
  }
  const extra = answeredEvidenceReferences(session.view().record);
  assert.equal(extra.omitted, 0);
  assert.deepEqual(
    extra.references.map((ref) => ({
      handle: ref.handle,
      headings: "headings" in ref ? ref.headings : undefined,
      snapshotHash: ref.snapshotHash,
      url: "url" in ref ? ref.url : undefined,
      view: "view" in ref ? ref.view : undefined,
    })),
    [2, 1].map((index) => ({
      handle: `w${index + 1}`,
      headings: [],
      snapshotHash: createHash("sha256")
        .update(snapshots[index] ?? "")
        .digest("hex"),
      url,
      view: "page",
    }))
  );
  assert.ok(!JSON.stringify(extra).includes("snapshot."));
  assert.equal(started.scripted.remainingResponses(), 0);
});
