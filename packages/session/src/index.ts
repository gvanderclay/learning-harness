import type {
  Agent,
  AgentEvent,
  AgentOptions,
} from "@earendil-works/pi-agent-core";
import type {
  HistoryItemWire,
  SnapshotWire,
  StreamEvent,
} from "@learning-harness/contract";
import type { ModelRuntime } from "@learning-harness/models";
import type { ProbeTurn, TeacherHandoff } from "@learning-harness/phases";
import type { Mechanics } from "@learning-harness/questions";
import type {
  CommandId,
  CommandReceipt,
  DurableInput,
  RecordView,
  SessionId,
  TurnId,
} from "@learning-harness/record";

export interface Command {
  readonly action: DurableInput;
  readonly id: CommandId;
}
export type CommandOutcome =
  | {
      readonly kind: "accepted";
      readonly receipt: CommandReceipt;
      readonly replay: boolean;
    }
  | {
      readonly kind: "refused";
      readonly reason:
        | "busy"
        | "pending-question"
        | "already-answered"
        | "unknown-question"
        | "cannot-continue"
        | "id-reused"
        | "teacher-boundary";
    };
export interface SessionView {
  readonly record: RecordView;
  readonly recovery:
    | { readonly kind: "none" }
    | { readonly kind: "continue-required"; readonly turn: TurnId };
}
export interface SessionFeed {
  close(): void;
  /** First item is snapshot, then lifecycle initialization, then all events after the atomic cut. */
  readonly events: AsyncIterable<StreamEvent>;
}
export class Sessions {
  static async start(options: {
    readonly labsDirectory: string;
    readonly promptsDirectory: string;
    readonly models: ModelRuntime;
  }): Promise<Sessions> {
    throw new Error("not implemented");
  }
  async create(input: {
    readonly lab: string;
    readonly mechanics: Mechanics;
    readonly createId?: string;
  }): Promise<Session> {
    throw new Error("not implemented");
  }
  async open(id: SessionId): Promise<Session> {
    throw new Error("not implemented");
  }
  async close(): Promise<void> {
    throw new Error("not implemented");
  }
}

/** Only runtime writer. Public callers never operate RecordHandle or Agent. */
export class Session {
  declare readonly id: SessionId;
  view(): SessionView {
    throw new Error("not implemented");
  }
  async submit(command: Command): Promise<CommandOutcome> {
    throw new Error("not implemented");
  }
  async abort(): Promise<void> {
    throw new Error("not implemented");
  }
  async watch(): Promise<SessionFeed> {
    throw new Error("not implemented");
  }
  teacherHandoff(): TeacherHandoff | null {
    throw new Error("not implemented");
  }

  private async run(turn: TurnId): Promise<void> {
    throw new Error("not implemented");
  }
  private buildAgent(turn: TurnId, plan: ProbeTurn): Agent {
    throw new Error("not implemented");
  }
  private async onAgentEvent(turn: TurnId, event: AgentEvent): Promise<void> {
    throw new Error("not implemented");
  }
}

function preparePersistedRequest(
  plan: ProbeTurn,
  committed: RecordView,
  current: Parameters<NonNullable<AgentOptions["prepareRequest"]>>[0]
): ReturnType<NonNullable<AgentOptions["prepareRequest"]>> {
  throw new Error("not implemented");
}

/** Boundary adapters: storage and Pi shapes never cross the HTTP boundary raw. */
function snapshot(view: SessionView): SnapshotWire {
  throw new Error("not implemented");
}
function history(view: RecordView): readonly HistoryItemWire[] {
  throw new Error("not implemented");
}
