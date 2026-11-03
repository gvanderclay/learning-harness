import type {
  HistoryItemWire,
  SnapshotWire,
  StreamEvent,
} from "@learning-harness/contract";
import { phase } from "@learning-harness/phases";
import {
  isQuestionTool,
  type LearnerAnswer,
  type QuestionEntry,
  type Reveal,
  reveal,
} from "@learning-harness/questions";
import type {
  ProbeAssessment,
  QuestionState,
  RecordView,
  TranscriptEntry,
  TurnId,
} from "@learning-harness/record";
import { Type } from "typebox";
import { Value } from "typebox/value";
import type { SessionView } from "./index.ts";

type QuestionItem = Extract<HistoryItemWire, { kind: "question" }>;
type QuestionWire = QuestionItem["question"];
type AnswerWire = NonNullable<QuestionItem["answer"]>;
type RevealWire = NonNullable<QuestionItem["reveal"]>;
type RecoveryWire = SnapshotWire["recovery"];
type AssessmentWire = Extract<
  HistoryItemWire,
  { kind: "handoff" }
>["assessment"];

const interruptedSchema = Type.Object({ kind: Type.Literal("interrupted") });

function textOf(
  content: readonly { readonly type: string; readonly text?: string }[] | string
): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .flatMap((block) =>
      block.type === "text" && block.text !== undefined ? [block.text] : []
    )
    .join("");
}

export function questionWire(entry: QuestionEntry): QuestionWire {
  const { face } = entry;
  const details = face.details === undefined ? {} : { details: face.details };
  switch (face.kind) {
    case "probe":
      return {
        ...details,
        id: entry.id,
        kind: "probe",
        multiSelect: face.multiSelect,
        options: face.options.map(({ label, value }) => ({ label, value })),
        text: face.text,
      };
    case "recall":
      return { ...details, id: entry.id, kind: "recall", text: face.text };
    case "ask":
      return {
        ...details,
        id: entry.id,
        kind: "ask",
        multiSelect: face.multiSelect,
        options: face.options.map((option) => ({ ...option })),
        text: face.text,
      };
    default: {
      const exhaustive: never = face;
      return exhaustive;
    }
  }
}

function answerWire(answer: LearnerAnswer): AnswerWire {
  if (answer.kind === "skipped") {
    return { answeredAt: answer.answeredAt, kind: "skipped" };
  }
  const thinking = {
    ...(answer.thinking === undefined ? {} : { thinking: answer.thinking }),
    ...(answer.thinkingWhileReading === undefined
      ? {}
      : { thinkingWhileReading: answer.thinkingWhileReading }),
  };
  switch (answer.kind) {
    case "probe":
      return {
        ...thinking,
        answeredAt: answer.answeredAt,
        correct: answer.correct,
        dontKnow: answer.dontKnow,
        kind: "probe",
        values: [...answer.values],
        ...(answer.confidence === undefined
          ? {}
          : { confidence: answer.confidence }),
      };
    case "recall":
      return {
        ...thinking,
        answeredAt: answer.answeredAt,
        kind: "recall",
        text: answer.text,
      };
    case "ask":
      return {
        ...thinking,
        answeredAt: answer.answeredAt,
        kind: "ask",
        values: [...answer.values],
        ...(answer.other === undefined ? {} : { other: answer.other }),
        ...(answer.text === undefined ? {} : { text: answer.text }),
      };
    default: {
      const exhaustive: never = answer;
      return exhaustive;
    }
  }
}

function revealWire(shown: Reveal): RevealWire {
  return shown.kind === "probe"
    ? { ...shown, correctValues: [...shown.correctValues] }
    : { ...shown };
}

export function assessmentWire(assessment: ProbeAssessment): AssessmentWire {
  return {
    strands: assessment.strands.map((strand) => ({ ...strand })),
    ...(assessment.summary === undefined
      ? {}
      : { summary: assessment.summary }),
  };
}

function questionItem(state: QuestionState): QuestionItem | undefined {
  switch (state.kind) {
    case "pending":
      return {
        id: state.entry.id,
        kind: "question",
        question: questionWire(state.entry),
      };
    case "answered":
      return {
        answer: answerWire(state.answer),
        id: state.entry.id,
        kind: "question",
        question: questionWire(state.entry),
        ...(state.answer.kind === "skipped"
          ? {}
          : { reveal: revealWire(reveal(state.entry, state.answer)) }),
      };
    case "rejected":
      return;
    default: {
      const exhaustive: never = state;
      return exhaustive;
    }
  }
}

function itemsOf(
  entry: TranscriptEntry,
  view: RecordView,
  provisional: TurnId | null
): HistoryItemWire[] {
  switch (entry.kind) {
    case "user":
      return entry.origin === "learner"
        ? [
            {
              author: "learner",
              failed: false,
              id: entry.id,
              kind: "text",
              text: textOf(entry.message.content),
            },
          ]
        : [];
    case "assistant": {
      const failed =
        entry.message.stopReason === "error" ||
        entry.message.stopReason === "aborted";
      const text = textOf(entry.message.content);
      const said: HistoryItemWire[] =
        text.length > 0 || failed
          ? [{ author: "tutor", failed, id: entry.id, kind: "text", text }]
          : [];
      if (entry.turn === provisional) {
        return said;
      }
      const asked = entry.questions.flatMap((question) => {
        const state = view.questions.find((s) => s.entry.id === question.id);
        const item = state ? questionItem(state) : undefined;
        return item ? [item] : [];
      });
      return [...said, ...asked];
    }
    case "tool": {
      const conclusion = view.phaseEvents.find(
        (event) =>
          event.source.assistantId === entry.source.assistantId &&
          event.source.ordinal === entry.source.ordinal
      );
      if (conclusion) {
        return [
          {
            assessment: assessmentWire(conclusion.assessment),
            id: conclusion.id,
            kind: "handoff",
          },
        ];
      }
      return Value.Check(interruptedSchema, entry.message.details) &&
        !isQuestionTool(entry.message.toolName)
        ? [
            {
              id: entry.id,
              kind: "interrupted-tool",
              name: entry.message.toolName,
              text: textOf(entry.message.content),
            },
          ]
        : [];
    }
    case "probe-handoff":
      return [];
    default: {
      const exhaustive: never = entry;
      return exhaustive;
    }
  }
}

/** The learner's conversation: no lab material, raw arguments, answer keys or rejected cards. Cards
 * the running turn asked stay hidden until it settles, since a mixed batch may still withdraw them. */
export function history(view: RecordView): readonly HistoryItemWire[] {
  const provisional = view.turn.kind === "unfinished" ? view.turn.id : null;
  return view.entries.flatMap((entry) => itemsOf(entry, view, provisional));
}

function recoveryWire(view: SessionView): RecoveryWire {
  return view.recovery.kind === "none"
    ? { kind: "none" }
    : { kind: "continue-required", turnId: view.recovery.turn };
}

export function snapshot(view: SessionView): SnapshotWire {
  return {
    history: [...history(view.record)],
    id: view.record.id,
    lab: view.record.lab,
    phase: phase(view.record).kind,
    recovery: recoveryWire(view),
    revision: view.record.revision,
  };
}

export function agentEnd(view: SessionView): StreamEvent {
  return {
    recovery: recoveryWire(view),
    revision: view.record.revision,
    type: "agent_end",
  };
}
