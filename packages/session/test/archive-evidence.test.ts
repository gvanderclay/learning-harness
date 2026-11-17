import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { candidateOf } from "@learning-harness/questions";
import type { RecordView, TranscriptEntry } from "@learning-harness/record";
import { archiveTools } from "../src/archive.ts";
import { history } from "../src/history.ts";
import { catalogOf, resolveEvidence } from "../src/probe-evidence.ts";
import { checkPacket } from "../src/probe-verifier.ts";

test("saved course archive reads support criteria/checks without grants; misquotes and changed snapshots refuse", async () => {
  const text =
    "4|One mechanism explains\n5|both effects.\n6|A second prediction follows.";
  const tools = archiveTools({
    list: async () => [],
    read: async () => ({ fileHash: "file-hash", text }),
  });
  const read = tools.find((tool) => tool.name === "archive_read");
  assert.ok(read);
  const result = await read.execute("read", {
    end: 6,
    path: "chapter.md",
    source: "source",
    start: 4,
  });
  const packet = {
    buildsOn: [],
    course: "course-1234abcd",
    goal: "Explain effects",
    goodPerformance: null,
    lab: "",
    lesson: "c1-l1",
    material: [],
    milestone: { name: "Explain", sentences: [] },
    number: "1.1",
    otherLessons: [],
    outcomes: ["Explain effects"],
    title: "Effects",
  };
  const entries: TranscriptEntry[] = [
    {
      id: "lesson-material",
      kind: "user",
      message: { content: JSON.stringify(packet), role: "user", timestamp: 1 },
      origin: "lesson-material",
    },
    {
      id: "read-result",
      kind: "tool",
      message: {
        role: "toolResult",
        timestamp: 2,
        toolCallId: "read",
        toolName: "archive_read",
        ...result,
        isError: result.isError ?? false,
      },
      source: { assistantId: "assistant", ordinal: 0 },
      turn: "turn" as Extract<TranscriptEntry, { kind: "tool" }>["turn"],
    },
  ];
  const view = {
    contextLayout: "event-anchored",
    entries,
    lesson: packet,
  } as unknown as RecordView;
  const item = catalogOf(view).find((source) => source.handle === "a1");
  assert.equal(item?.kind, "archive");
  const quote = "4|One mechanism explains 5|both effects.";
  const resolved = resolveEvidence(view, [{ handle: "a1", quote }]);
  assert.ok("evidence" in resolved);
  assert.deepEqual(resolved.evidence.canonicalPaths, []);
  const { evidence } = resolved.evidence;
  assert.equal(evidence[0]?.kind, "archive");
  assert.equal(
    "snapshotHash" in (evidence[0] ?? {}) && evidence[0]?.snapshotHash,
    createHash("sha256").update(text).digest("hex")
  );
  const candidate = candidateOf("probe", {
    correctAnswer: "one",
    explanation: "One mechanism.",
    options: [
      { label: "One mechanism", value: "one" },
      { label: "Unrelated effects", value: "many" },
    ],
    question: "What explains both effects?",
  });
  assert.ok("candidate" in candidate);
  const input = {
    criterion: {
      ability: "Explain effects",
      evidence,
      expectation: "Explain the mechanism",
      id: "o1",
      mode: "sourced" as const,
    },
    evidence,
    goal: "Explain effects",
    question: candidate.candidate.entry,
    tool: "probe",
    view,
  };
  const checked = checkPacket(input);
  assert.ok("packet" in checked);
  assert.equal(checked.manifest.sources[0]?.kind, "archive");
  for (const ref of [
    { handle: "a1", quote: "4|Two mechanisms explain 5|both effects." },
    { handle: "a1", quote: "One mechanism explains both effects." },
    { handle: "a1", lineEnd: 5, lineStart: 4, quote },
  ]) {
    assert.ok("error" in resolveEvidence(view, [ref]));
  }
  assert.ok(
    "error" in
      resolveEvidence(
        {
          ...view,
          entries: entries.slice(1),
          lesson: undefined,
        } as unknown as RecordView,
        [{ handle: "a1", quote }]
      ),
    "archive support is course-only"
  );
  const changed = structuredClone(view);
  const [, entry] = changed.entries;
  assert.ok(entry?.kind === "tool");
  (entry.message.details as { source: { text: string } }).source.text =
    "Changed";
  assert.ok("error" in checkPacket({ ...input, view: changed }));
  // Public projection contains only a source-read, not private archive evidence.
  const publicView = {
    ...view,
    phaseEvents: [],
    plans: [],
    questions: [],
    turn: { kind: "idle" },
  } as unknown as RecordView;
  assert.ok(
    history(publicView).some(
      (source) =>
        source.kind === "source-read" &&
        source.tool === "archive_read" &&
        source.text === text
    )
  );
});
