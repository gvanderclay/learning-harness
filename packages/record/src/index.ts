import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type {
  AssistantMessage,
  ToolResultMessage,
  UserMessage,
} from "@earendil-works/pi-ai";
import type {
  AnswerInput,
  CallRef,
  LearnerAnswer,
  Mechanics,
  QuestionEntry,
  QuestionId,
} from "@learning-harness/questions";

export type SessionId = string & { readonly sessionId: unique symbol };
export type TurnId = string & { readonly turnId: unique symbol };
export type CommandId = string & { readonly commandId: unique symbol };
export interface ProbeAssessment {
  readonly strands: readonly {
    readonly strand: string;
    readonly assessment: string;
  }[];
  readonly summary?: string;
}
/** Explicit event, not inference from an arbitrary successful result. */
export interface ProbeConcluded {
  readonly assessment: ProbeAssessment;
  readonly id: string;
  readonly source: CallRef;
  readonly type: "probe-concluded";
}
export interface AnswerDetails {
  readonly answer: LearnerAnswer;
  readonly kind: "learner-answer";
  readonly question: QuestionId;
}
export interface ProbeSuccessDetails {
  readonly event: ProbeConcluded;
  readonly ok: true;
}
export interface ProbeRefusalDetails {
  readonly error: string;
  readonly ok: false;
}
export interface ProbeHandoff {
  readonly conclusionId: string;
  /** LearnHarness HANDOFF_TEXT as it was when saved. Stored, so a prompt edit never rewrites old
   * model-facing history or its cache prefix (graft from candidate 1). */
  readonly content: string;
  readonly id: string;
  readonly kind: "probe-handoff";
  readonly timestamp: number;
}

/** Read boundary exposes knowledge, never mutable storage or raw JSON. */
export type TranscriptEntry =
  | {
      readonly kind: "user";
      readonly id: string;
      readonly origin: "learner" | "lab-material" | "resume";
      readonly message: UserMessage;
    }
  | {
      readonly kind: "assistant";
      readonly id: string;
      readonly turn: TurnId;
      readonly message: AssistantMessage;
      readonly questions: readonly QuestionEntry[];
    }
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly turn: TurnId;
      readonly source: CallRef;
      readonly message: ToolResultMessage;
    }
  | ProbeHandoff;
export type QuestionState =
  | { readonly kind: "pending"; readonly entry: QuestionEntry }
  | {
      readonly kind: "answered";
      readonly entry: QuestionEntry;
      readonly answer: LearnerAnswer;
    }
  | {
      readonly kind: "rejected";
      readonly entry: QuestionEntry;
      readonly reason: string;
    };
export type TurnState =
  | { readonly kind: "none" }
  | {
      readonly kind: "unfinished";
      readonly id: TurnId;
      readonly command: CommandId;
    }
  | {
      readonly kind: "settled";
      readonly id: TurnId;
      readonly outcome: "complete" | "aborted" | "failed";
    }
  | { readonly kind: "interrupted"; readonly id: TurnId };
export interface RecordView {
  readonly entries: readonly TranscriptEntry[];
  readonly id: SessionId;
  readonly lab: string;
  readonly mechanics: Mechanics;
  readonly phaseEvents: readonly ProbeConcluded[];
  readonly questions: readonly QuestionState[];
  readonly revision: number;
  readonly turn: TurnState;
}
export interface CommandReceipt {
  readonly id: CommandId;
  readonly revision: number;
  readonly turn: TurnId | null;
}
export type DurableInput =
  | { readonly kind: "message"; readonly text: string }
  | {
      readonly kind: "answer";
      readonly question: QuestionId;
      readonly answer: AnswerInput;
    }
  | { readonly kind: "continue" };
export type RecordChange =
  | {
      readonly kind: "input";
      readonly command: CommandId;
      readonly input: DurableInput;
      readonly now: number;
    }
  | {
      readonly kind: "message-end";
      readonly turn: TurnId;
      readonly messageId: string;
      readonly message: AgentMessage;
    }
  | {
      readonly kind: "settle";
      readonly turn: TurnId;
      readonly outcome: "complete" | "aborted" | "failed";
      readonly now: number;
    };
export type CommitResult =
  | {
      readonly kind: "accepted";
      readonly view: RecordView;
      readonly receipt: CommandReceipt;
      readonly startTurn: TurnId | null;
    }
  | { readonly kind: "committed"; readonly view: RecordView }
  | {
      readonly kind: "conflict";
      readonly reason:
        | "id-reused"
        | "pending-question"
        | "already-answered"
        | "cannot-continue";
    }
  | { readonly kind: "unknown-question" };
export interface RepairReport {
  readonly addedHandoff: boolean;
  readonly interrupted: readonly CallRef[];
  readonly reposed: readonly QuestionId[];
}

/** Owns one file. No mutation escape hatch; immutable candidates replace current state only after rename. */
export interface RecordHandle {
  commit(change: RecordChange): Promise<CommitResult>;
  receipt(
    id: CommandId,
    input: DurableInput
  ): CommandReceipt | "id-reused" | null;
  view(): RecordView;
}
export interface RecordStore {
  close(): Promise<void>;
  create(input: {
    readonly lab: string;
    readonly mechanics: Mechanics;
    readonly createId: string;
    readonly initialMaterial: () => Promise<string>;
  }): Promise<RecordHandle>;
  open(id: SessionId): Promise<{
    readonly record: RecordHandle;
    readonly repair: RepairReport;
  } | null>;
}
/** Exclusive app-store lease; validates contained paths, refuses a second backend. */
export async function openStore(labsDirectory: string): Promise<RecordStore> {
  throw new Error("not implemented");
}

interface SessionFileV1 {
  readonly commands: readonly {
    readonly receipt: CommandReceipt;
    readonly fingerprint: string;
  }[];
  readonly createdAt: number;
  readonly createId: string;
  readonly entries: readonly TranscriptEntry[];
  readonly id: SessionId;
  readonly lab: string;
  readonly mechanics: Mechanics;
  readonly revision: number;
  readonly turn: TurnState;
  readonly updatedAt: number;
  readonly version: 1;
}
function decodeFile(value: unknown): SessionFileV1 {
  throw new Error("not implemented");
}
function reduce(
  file: SessionFileV1,
  change: RecordChange
): { readonly next: SessionFileV1; readonly result: CommitResult } {
  throw new Error("not implemented");
}
function repair(
  file: SessionFileV1,
  now: number
): { readonly next: SessionFileV1; readonly report: RepairReport } {
  throw new Error("not implemented");
}
async function atomicReplace(path: string, next: SessionFileV1): Promise<void> {
  throw new Error("not implemented");
}
