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
import type {
  ReviewCommand,
  ReviewOutcome,
  reviewInbox,
} from "@learning-harness/review";
import type { Compaction } from "./compaction.ts";
import type { CourseAttempt } from "./course-attempt.ts";
import type { CourseClaims } from "./course-claims.ts";
import type {
  CourseAnswerEvidence,
  CourseEvidencePolicy,
} from "./course-evidence.ts";
import type {
  CourseRemovalAction,
  CourseRemovalFault,
  CourseRemovalPlan,
} from "./course-removal.ts";
import type { SavedPlan } from "./plan.ts";
import { openLeasedStore } from "./store.ts";
import type { NudgeReason } from "./texts.ts";

// biome-ignore lint/performance/noBarrelFile: record is a root-only public package boundary.
export {
  activeCompaction,
  type Checkpoint,
  type Compaction,
} from "./compaction.ts";
export {
  attemptCreateId,
  type CourseAttempt,
  followsCourseAttempt,
  type SealedCourseAttempt,
} from "./course-attempt.ts";
export {
  COURSE_EVIDENCE_TOOL,
  type CourseAnswerEvidence,
  type CourseEvidencePolicy,
  courseAnswerEvidence,
  courseEvidenceInput,
  courseEvidenceJudgment,
  evidenceFormat,
} from "./course-evidence.ts";
export {
  type CourseRemovalAction,
  CourseRemovalError,
  type CourseRemovalFault,
  type CourseRemovalPlan,
} from "./course-removal.ts";
export { decodeFile } from "./file.ts";
export { learningSessionIdFor } from "./ids.ts";
export {
  courseLesson,
  type LessonPacket,
  lessonOutcomeProblem,
} from "./lesson.ts";
export type {
  PlanEdge,
  PlanNode,
  PlanToolResult,
  PlanTree,
  SavedPlan,
} from "./plan.ts";
export {
  createTree,
  PlanTreeError,
  parseMermaidPlan,
  planFromMermaid,
  savedPlans,
} from "./plan.ts";
export {
  normalizedProblem,
  type PracticeConclusion,
  type PracticeMaterial,
  type PracticeProblem,
  practiceConclusionSchema,
  practiceExchanges,
  practiceProblemSchema,
} from "./practice.ts";
export {
  completionCatalog,
  conclusionEvidence,
  conclusionRetryMessage,
  diagnosticAnswers,
  finishChoiceAdmission,
  finishChoices,
  limitationText,
} from "./probe-conclusion.ts";
export type {
  CompletionEvidence,
  ConclusionPolicy,
} from "./probe-conclusion-schema.ts";
export {
  admitSourceGrounded,
  type CheckReceipt,
  type Criterion,
  consentFor,
  currentPreparation,
  currentTarget,
  type Evidence,
  type EvidenceViewManifest,
  type GapReport,
  gapDetailsProblem,
  type LearnerEvidence,
  type PdfEvidence,
  PROBE_BOUNDS,
  PROBE_POLICY,
  type Preparation,
  preparationDetailsProblem,
  preparedTarget,
  refusalMessage,
  savedGaps,
  savedPreparations,
  savedReceipts,
  sourceGapCorrection,
  type Target,
  type TextEvidence,
  targetDetailsProblem,
  usedReceipts,
  type WebEvidence,
  type WebPageEvidence,
} from "./probe-preparation.ts";
export { canContinue, recordRecovery } from "./recovery.ts";
export { repair } from "./repair.ts";
export { NUDGE_TEXT, type NudgeReason } from "./texts.ts";
export { learningPhase, prefixView, questionRefusal } from "./transcript.ts";

export class RecordAccessError extends Error {
  readonly reason:
    | "missing-lab"
    | "invalid-lab"
    | "id-reused"
    | "course-attempt"
    | "stale-attempt";

  constructor(
    reason: RecordAccessError["reason"],
    message: string,
    options?: ErrorOptions
  ) {
    super(message, options);
    this.reason = reason;
  }
}

export class RecordFileError extends Error {
  readonly reason: "unsupported-record" | "corrupt-record";

  constructor(
    message: string,
    options?: ErrorOptions,
    reason: RecordFileError["reason"] = "corrupt-record"
  ) {
    super(message, options);
    this.reason = reason;
  }
}

export type SessionId = string & { readonly sessionId: unique symbol };
export type TurnId = string & { readonly turnId: unique symbol };
export type CommandId = string & { readonly commandId: unique symbol };
export interface ProbeAssessment {
  readonly forLearner?: string;
  readonly strands: readonly {
    readonly strand: string;
    readonly assessment: string;
  }[];
  readonly summary?: string;
}
/** Explicit event, not inference from an arbitrary successful result. */
export interface ProbeConcluded {
  readonly assessment: ProbeAssessment;
  readonly completion?: import("./probe-conclusion-schema.ts").CompletionEvidence;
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
  /** LearnHarness HANDOFF_TEXT (plus the spec §11 clause) as it was when saved.
   * Stored, so a prompt edit never rewrites old model-facing history or its cache prefix
   * (graft from candidate 1). */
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
      /** "resume" and "nudge" are app-authored and hidden from the learner. */
      readonly origin:
        | "learner"
        | "lab-material"
        | "lesson-material"
        | "resume"
        | "nudge";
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
      readonly outcome: "complete" | "aborted" | "failed" | "stalled";
    }
  | { readonly kind: "interrupted"; readonly id: TurnId };
export type TeacherHandoff =
  | { readonly kind: "none" }
  | {
      readonly kind: "pending";
      readonly conclusionId: string;
      readonly automatic: boolean;
    }
  | {
      readonly kind: "consumed";
      readonly conclusionId: string;
      readonly turn: TurnId;
    };
export interface QueuedSteer {
  readonly id: string;
  readonly text: string;
  readonly timestamp: number;
}
export interface RecordView {
  readonly compactions?: readonly Compaction[];
  /** Stamped at creation; absent means the historical request layout. */
  readonly contextLayout: "event-anchored" | "legacy";
  readonly courseAttempt?: CourseAttempt;
  readonly courseEvidencePolicy?: CourseEvidencePolicy;
  readonly currentPlan: SavedPlan | null;
  readonly entries: readonly TranscriptEntry[];
  readonly id: SessionId;
  readonly kind: "learning" | "practice";
  readonly lab?: string;
  readonly lesson?: import("./lesson.ts").LessonPacket;
  readonly mechanics: Mechanics;
  readonly phaseEvents: readonly ProbeConcluded[];
  readonly plans: readonly SavedPlan[];
  readonly practice?: import("./practice.ts").PracticeMaterial;
  /** Stamped at creation; absent means the historical baseline prober policy. */
  readonly probeConclusionPolicy?: import("./probe-conclusion-schema.ts").ConclusionPolicy;
  readonly probePolicy: "source-grounded" | "historical";
  readonly questions: readonly QuestionState[];
  readonly queuedSteers: readonly QueuedSteer[];
  readonly revision: number;
  readonly teacherHandoff: TeacherHandoff;
  readonly title?: string;
  readonly turn: TurnState;
}
export type RecordRecovery =
  | { readonly kind: "none" }
  | {
      readonly kind:
        | "continue-required"
        | "reply-failed"
        | "reply-aborted"
        | "reply-missing"
        | "reply-stalled";
      readonly turn: TurnId;
    }
  | { readonly kind: "teacher-pending"; readonly conclusionId: string };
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
  | { readonly kind: "continue" }
  | { readonly kind: "dismiss-steer"; readonly steer: string }
  | { readonly kind: "use-lab"; readonly lab: string };
export type RecordChange =
  | {
      readonly kind: "finish-course";
      readonly seal: import("./course-attempt.ts").SealedCourseAttempt;
    }
  | {
      readonly kind: "deliver-steers";
      readonly turn: TurnId;
      readonly now: number;
    }
  | {
      readonly kind: "compaction";
      readonly compaction: Compaction;
      readonly revision: number;
    }
  | { readonly kind: "teacher-handoff"; readonly now: number }
  | {
      readonly kind: "input";
      readonly command: CommandId;
      readonly input: DurableInput;
      /** Session liveness can outlast the record ticket while settlement saves. */
      readonly queue?: boolean;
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
      readonly outcome: "complete" | "aborted" | "failed" | "stalled";
      readonly now: number;
    }
  | {
      /** A hidden note after this turn's completed reply that called no tool (spec §6.6). */
      readonly kind: "nudge";
      readonly turn: TurnId;
      readonly messageId: string;
      readonly reason: NudgeReason;
      /** New notes store the contextual text verbatim; old callers keep the baseline. */
      readonly text?: string;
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
        | "finished-attempt"
        | "stale-attempt"
        | "pending-question"
        | "already-answered"
        | "cannot-continue"
        | "busy"
        | "lab-already-associated"
        | "practice-material-fixed"
        | "steer-not-queued";
    }
  | { readonly kind: "unknown-question" };
export interface RepairReport {
  readonly addedHandoff: boolean;
  readonly interrupted: readonly CallRef[];
  readonly reposed: readonly QuestionId[];
}

/** A failure before the rename leaves the file unchanged. After the rename the file holds the new
 * text, but a crash may still undo it until the directory sync succeeds, so the outcome is unknown. */
export class RecordSaveError extends Error {
  readonly outcome: "unchanged" | "unknown";

  constructor(
    input: {
      readonly outcome: RecordSaveError["outcome"];
      readonly path: string;
    },
    options: { readonly cause: unknown }
  ) {
    super(
      input.outcome === "unchanged"
        ? `Saving ${input.path} failed, so the file keeps its last saved state. Its handle refuses commits until the session is reopened.`
        : `Saving ${input.path} replaced the file but could not sync its directory, so whether the change is saved is unknown. Its handle refuses commits until the session is reopened. Reopening reads what the disk holds, and a command retried there with the same id returns its receipt if the change was saved.`,
      options
    );
    this.outcome = input.outcome;
  }
}

/** Owns one file. No mutation escape hatch; immutable candidates replace current state only after rename. */
export interface RecordHandle {
  commit: (change: RecordChange) => Promise<CommitResult>;
  receipt: (
    id: CommandId,
    input: DurableInput
  ) => CommandReceipt | "id-reused" | null;
  view: () => RecordView;
}
export interface SavedLearningSessionSummary {
  readonly createdAt: number;
  readonly id: SessionId;
  readonly mechanics: Mechanics;
  readonly phase: "probe" | "plan" | "teach" | "practice";
  readonly revision: number;
  readonly title: string;
  readonly updatedAt: number;
  readonly waiting?: "answer" | "reply" | "retry";
}
export interface StoredLearningSessions {
  readonly learningSessions: readonly SavedLearningSessionSummary[];
  readonly unavailableLearningSessions: number;
}
export interface StoredLab {
  readonly id: string;
  readonly spec: string;
}
export interface CourseAttemptListing
  extends Pick<CourseAttempt, "build" | "chainStart" | "ordinal"> {
  readonly lesson: import("./lesson.ts").LessonPacket;
  readonly result?: import("@learning-harness/contract").CourseAttemptSummaryWire;
  readonly revision: number;
  readonly scoring?: {
    readonly answers: readonly CourseAnswerEvidence[];
    readonly outcomes: import("@learning-harness/contract").CourseAttemptResultWire["outcomes"];
    readonly observed: boolean;
  };
  readonly session: SessionId;
  readonly updatedAt: number;
}
export interface StoredCourseProgress {
  /** null means the attempt roster could not be authenticated to its owners. */
  readonly attempts: readonly CourseAttemptListing[] | null;
  /** undefined means no file, null means it could not be read safely. */
  readonly claims?: CourseClaims | null;
}
export interface RecordStore {
  close: () => Promise<void>;
  courseIncarnation: (
    course: string,
    mode?: "display"
  ) => Promise<string | undefined>;
  readonly courseRemovalPending: boolean;
  /** Requires an admitted learning root and session admission excluding removal.
   * The leased store lane revalidates the selected publication and owner. */
  createCourseAttempt: (input: {
    readonly assertCurrent: () => Promise<void>;
    readonly build: string;
    readonly chainStart: number;
    readonly contextLayout?: "event-anchored";
    readonly incarnation: string;
    readonly lesson: import("./lesson.ts").LessonPacket;
    readonly ordinal: number;
  }) => Promise<RecordHandle>;
  createLearning: (input: {
    /** Learning sessions only; a practice session never carries the stamp. */
    readonly contextLayout?: "event-anchored";
    readonly practiceFrom?: SessionId;
    readonly mechanics: Mechanics;
    readonly createId: string;
  }) => Promise<RecordHandle>;
  deleteLearning: (id: SessionId) => Promise<boolean>;
  /** Read creation identity without repairing, adopting or saving the record.
   * null is a typed-goal/practice record; undefined means no record. */
  lessonFor: (
    id: SessionId
  ) => Promise<
    { readonly course: string; readonly lesson: string } | null | undefined
  >;
  list: () => Promise<readonly StoredLab[]>;
  listLearning: () => Promise<StoredLearningSessions>;
  open: (id: SessionId) => Promise<{
    readonly record: RecordHandle;
    readonly repair: RepairReport;
  } | null>;
  /** These operations also require the builder's root-wide writer lock. */
  prepareCourseRemoval: (
    course: string,
    action: CourseRemovalAction
  ) => Promise<CourseRemovalPlan>;
  /** Read this exact attempt from its canonical owner without repairing or running it. */
  readCourseAttempt: (
    course: string,
    lesson: string,
    session: SessionId
  ) => Promise<RecordView | undefined>;
  /** Read the ordered, contiguous lineage of all build chains without repairing it. */
  readCourseHistory: (
    course: string,
    lesson: string,
    allowMissingFinalCards?: boolean
  ) => Promise<readonly RecordView[]>;
  readCourseProgress: (
    course: string,
    lessons: readonly string[],
    mode: "page" | "list"
  ) => Promise<StoredCourseProgress>;
  /** Narrow contained spec read; does not associate a lab or modify any record. */
  readLab: (
    lab: string
  ) => Promise<{ readonly id: string; readonly spec: string }>;
  recoverCourseRemoval: () => Promise<void>;
  removeCourse: (plan: CourseRemovalPlan) => Promise<void>;
  review: (command: ReviewCommand, now?: number) => Promise<ReviewOutcome>;
  /** Explicitly reopen the aggregate from disk; required after an uncertain review write. */
  reviewInbox: () => Promise<ReturnType<typeof reviewInbox>>;
  setCourseClaim: (input: {
    readonly build: string;
    readonly claimed: boolean;
    readonly course: string;
    readonly lesson: string;
    readonly incarnation: string;
    /** Revalidate the builder publication in the serialized write lane. */
    readonly assertCurrent: () => Promise<void>;
  }) => Promise<void>;
}
/** Exclusive app-store lease; validates contained paths, refuses a second backend. */
export function openStore(
  labsDirectory: string,
  learningDirectory: string,
  courseRemovalFault?: CourseRemovalFault
): Promise<RecordStore> {
  return openLeasedStore(labsDirectory, learningDirectory, courseRemovalFault);
}
