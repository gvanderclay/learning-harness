import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { candidateOf } from "@learning-harness/questions";
import {
  courseLesson,
  currentTarget,
  type LessonPacket,
  type RecordView,
  type TranscriptEntry,
} from "@learning-harness/record";
import { compactionHead } from "../src/compaction-state.ts";
import { resolveEvidence } from "../src/probe-evidence.ts";
import { checkPacket } from "../src/probe-verifier.ts";

const material =
  "One physical principle explains two observable effects.\n".repeat(2400);
const hash = createHash("sha256").update(material).digest("hex");
const packet: LessonPacket = {
  buildsOn: [],
  course: "physics-1234abcd",
  goal: "Explain two effects",
  goodPerformance: null,
  lab: "No lab: conceptual analysis.",
  lesson: "c1-l1",
  material: [{ hash, label: "Reference", text: material }],
  milestone: { name: "Explain", sentences: [] },
  number: "1.1",
  otherLessons: [{ goal: "A different goal.", title: "Another lesson" }],
  outcomes: ["Explain the first effect.", "Explain the second effect."],
  title: "Two effects",
};
const entry: TranscriptEntry = {
  id: "lesson-material",
  kind: "user",
  message: { content: JSON.stringify(packet), role: "user", timestamp: 1 },
  origin: "lesson-material",
};
test("whole course packet, ordered outcomes and material identities survive compaction without becoming learner input", () => {
  const view = {
    compactions: [
      {
        id: "cut",
        result: {
          firstKeptEntryId: "kept",
          kind: "complete",
          state: { asOfEntryId: "kept", text: "state" },
          summary: "A lossy summary.",
        },
        timestamp: 3,
      },
    ],
    contextLayout: "event-anchored",
    entries: [
      entry,
      {
        id: "kept",
        kind: "user",
        message: { content: "Continue", role: "user", timestamp: 2 },
        origin: "learner",
      },
    ],
    lesson: packet,
  } as unknown as RecordView;
  assert.deepEqual(currentTarget(view.entries), {
    anchors: ["lesson-material"],
    goal: packet.goal,
    revision: 1,
  });
  const head = compactionHead(view)[0]?.content;
  assert.ok(head);
  assert.ok(
    head.includes(JSON.stringify(packet)),
    "a 120k+ packet is never truncated"
  );
  assert.ok(head.includes(hash));
  assert.deepEqual(courseLesson(view.entries)?.outcomes, packet.outcomes);
  const evidence = resolveEvidence(view, [
    {
      handle: "m1",
      quote: "One physical principle explains two observable effects.",
    },
  ]);
  assert.ok("evidence" in evidence);
  assert.deepEqual(evidence.evidence.canonicalPaths, []);
  const question = candidateOf("probe", {
    correctAnswer: "one",
    explanation: "One physical principle explains both effects.",
    options: [
      { label: "One principle", value: "one" },
      { label: "Unrelated mechanisms", value: "many" },
    ],
    question: "Which account is supported?",
  });
  assert.ok("candidate" in question);
  const check = checkPacket({
    criterion: {
      ability: packet.outcomes[0] ?? "",
      evidence: evidence.evidence.evidence,
      expectation: "Explain the mechanism.",
      id: "o1",
      mode: "sourced",
    },
    evidence: evidence.evidence.evidence,
    goal: packet.goal,
    question: question.candidate.entry,
    tool: "probe",
    view,
  });
  assert.ok("packet" in check);
  assert.ok(check.json.includes(hash));
  const reflowed = resolveEvidence(view, [
    {
      handle: "m1",
      quote: "  One physical\n\nprinciple explains\t two observable effects.  ",
    },
  ]);
  assert.ok("evidence" in reflowed);
  assert.equal(reflowed.evidence.evidence[0]?.kind, "lesson");
  assert.equal(
    reflowed.evidence.evidence[0] &&
      "snapshotHash" in reflowed.evidence.evidence[0]
      ? reflowed.evidence.evidence[0].snapshotHash
      : undefined,
    hash
  );
  const misquote = resolveEvidence(view, [
    {
      handle: "m1",
      quote: "One physical principle explains three observable effects.",
    },
  ]);
  assert.ok("error" in misquote);
  assert.ok(misquote.error.includes("prefix characters match"));
  assert.ok(misquote.error.includes("not a missing folder grant"));
});
