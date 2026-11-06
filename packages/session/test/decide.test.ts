import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  type QuestionEntry,
  type QuestionId,
  questionFromCall,
} from "@learning-harness/questions";
import type {
  CommandId,
  CommandReceipt,
  DurableInput,
  ProbeConcluded,
  QuestionState,
  RecordView,
  SessionId,
  TranscriptEntry,
  TurnId,
  TurnState,
} from "@learning-harness/record";
import { decide } from "../src/decide.ts";

function isTurnId(value: string): value is TurnId {
  return value.startsWith("turn:");
}
const sessionIdPattern = /^[0-9a-f]{32}$/u;
function isSessionId(value: string): value is SessionId {
  return sessionIdPattern.test(value);
}
function isCommandId(value: string): value is CommandId {
  return value.length > 0;
}
const commandText = "m1";
const commandId = isCommandId(commandText) ? commandText : assert.fail();
const probeArgs = {
  correctAnswer: "many",
  explanation: "All concurrent misses reach the database.",
  options: [
    { label: "One", value: "one" },
    { label: "Many", value: "many" },
  ],
  question: "How many readers hit the database when a hot key expires?",
};
const turnText = "turn:t1";
const turn = isTurnId(turnText) ? turnText : assert.fail();
const sessionText = "0".repeat(32);
const sessionId = isSessionId(sessionText) ? sessionText : assert.fail();
const zero = { cacheRead: 0, cacheWrite: 0, input: 0, output: 0, total: 0 };

function assistant(
  entryId: string,
  stopReason: "stop" | "toolUse" | "aborted" = "stop"
): TranscriptEntry {
  return {
    id: entryId,
    kind: "assistant",
    message: {
      api: "test",
      content: [{ text: "Reply.", type: "text" }],
      model: "test",
      provider: "test",
      role: "assistant",
      stopReason,
      timestamp: 0,
      usage: { ...zero, cost: zero, totalTokens: 0 },
    },
    questions: [],
    turn,
  };
}

const user: TranscriptEntry = {
  id: "input:m1",
  kind: "user",
  message: { content: "Start this lab.", role: "user", timestamp: 0 },
  origin: "learner",
};

function question(ordinal: number): QuestionEntry {
  const built = questionFromCall(
    {
      arguments: probeArgs,
      id: `call-${ordinal}`,
      name: "probe",
      type: "toolCall",
    },
    { assistantId: "a1", ordinal },
    0
  );
  assert.equal(built.kind, "valid");
  return built.kind === "valid" ? built.entry : assert.fail();
}

const conclusion: ProbeConcluded = {
  assessment: { strands: [{ assessment: "Floor: misses.", strand: "cache" }] },
  id: "conclusion",
  source: { assistantId: "a1", ordinal: 0 },
  type: "probe-concluded",
};

function view(input: {
  readonly entries?: readonly TranscriptEntry[];
  readonly questions?: readonly QuestionState[];
  readonly turn?: TurnState;
  readonly concluded?: boolean;
}): RecordView {
  return {
    currentPlan: null,
    entries: input.entries ?? [user, assistant("a1")],
    id: sessionId,
    lab: "cache-stampede",
    mechanics: "choice",
    phaseEvents: input.concluded ? [conclusion] : [],
    plans: [],
    questions: input.questions ?? [],
    revision: 3,
    teacherHandoff: { kind: "none" },
    turn: input.turn ?? { id: turn, kind: "settled", outcome: "complete" },
  };
}

const first = question(0);
const second = question(1);
const message: DurableInput = { kind: "message", text: "Next." };
const continueInput: DurableInput = { kind: "continue" };
const answerTo = (target: QuestionId): DurableInput => ({
  answer: { kind: "skip" },
  kind: "answer",
  question: target,
});
const receipt: CommandReceipt = { id: commandId, revision: 2, turn };
const command = (action: DurableInput) => ({ action, id: "c1" });

describe("decide", () => {
  it("replays a saved receipt before checking a running turn or the teacher boundary", () => {
    assert.deepEqual(
      decide(view({ concluded: true }), true, command(message), receipt),
      {
        kind: "replay",
        outcome: { kind: "accepted", receipt, replay: true },
      }
    );
  });

  it("refuses a reused id with another payload, even while a turn runs", () => {
    assert.deepEqual(decide(view({}), true, command(message), "id-reused"), {
      kind: "refuse",
      reason: "id-reused",
    });
  });

  it("refuses a new command while a turn runs", () => {
    assert.deepEqual(
      decide(view({ concluded: true }), true, command(message), null),
      {
        kind: "refuse",
        reason: "busy",
      }
    );
  });

  it("refuses every action at the teacher boundary", () => {
    for (const action of [message, continueInput, answerTo(first.id)]) {
      assert.deepEqual(
        decide(
          view({
            concluded: true,
            questions: [{ entry: first, kind: "pending" }],
          }),
          false,
          command(action),
          null
        ),
        { kind: "refuse", reason: "teacher-boundary" }
      );
    }
  });

  it("refuses a message while a question is pending", () => {
    assert.deepEqual(
      decide(
        view({ questions: [{ entry: first, kind: "pending" }] }),
        false,
        command(message),
        null
      ),
      { kind: "refuse", reason: "pending-question" }
    );
  });

  it("accepts a message that starts a run", () => {
    assert.deepEqual(decide(view({}), false, command(message), null), {
      kind: "accept",
      startsRun: true,
    });
  });

  it("refuses an answer to an unknown question", () => {
    assert.deepEqual(
      decide(view({}), false, command(answerTo(first.id)), null),
      {
        kind: "refuse",
        reason: "unknown-question",
      }
    );
  });

  it("refuses an answer to a question already answered or withdrawn", () => {
    const states: QuestionState[] = [
      {
        answer: { answeredAt: 0, kind: "skipped", questionKind: "probe" },
        entry: first,
        kind: "answered",
      },
      { entry: second, kind: "rejected", reason: "Invalid." },
    ];
    for (const target of [first, second]) {
      assert.deepEqual(
        decide(
          view({ questions: states }),
          false,
          command(answerTo(target.id)),
          null
        ),
        { kind: "refuse", reason: "already-answered" }
      );
    }
  });

  it("accepts an answer without a run while a sibling stays pending", () => {
    const questions: QuestionState[] = [
      { entry: first, kind: "pending" },
      { entry: second, kind: "pending" },
    ];
    assert.deepEqual(
      decide(view({ questions }), false, command(answerTo(first.id)), null),
      {
        kind: "accept",
        startsRun: false,
      }
    );
  });

  it("accepts the last pending answer with a run", () => {
    const questions: QuestionState[] = [
      {
        answer: { answeredAt: 0, kind: "skipped", questionKind: "probe" },
        entry: first,
        kind: "answered",
      },
      { entry: second, kind: "pending" },
    ];
    assert.deepEqual(
      decide(view({ questions }), false, command(answerTo(second.id)), null),
      {
        kind: "accept",
        startsRun: true,
      }
    );
  });

  it("refuses Continue while a question is pending", () => {
    assert.deepEqual(
      decide(
        view({
          questions: [{ entry: first, kind: "pending" }],
          turn: { id: turn, kind: "interrupted" },
        }),
        false,
        command(continueInput),
        null
      ),
      { kind: "refuse", reason: "cannot-continue" }
    );
  });

  it("accepts Continue after an interrupted turn", () => {
    assert.deepEqual(
      decide(
        view({ turn: { id: turn, kind: "interrupted" } }),
        false,
        command(continueInput),
        null
      ),
      { kind: "accept", startsRun: true }
    );
  });

  it("accepts Continue when the record ends at input the model has not answered", () => {
    for (const entries of [[user], [user, assistant("a1", "aborted")]]) {
      assert.deepEqual(
        decide(view({ entries }), false, command(continueInput), null),
        {
          kind: "accept",
          startsRun: true,
        }
      );
    }
  });

  it("refuses Continue after a completed reply", () => {
    assert.deepEqual(decide(view({}), false, command(continueInput), null), {
      kind: "refuse",
      reason: "cannot-continue",
    });
  });
});
