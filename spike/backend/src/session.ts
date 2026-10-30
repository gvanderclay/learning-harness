import { EventEmitter } from "node:events";
import {
  Agent,
  type AgentEvent,
  type AgentMessage,
  type AgentTool,
} from "@earendil-works/pi-agent-core";
import {
  type AssistantMessage,
  createModels,
  declarationsEqual,
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentTools,
  type ToolResultMessage,
} from "@earendil-works/pi-ai";
import { initialSystemMessage } from "./prompts.ts";
import type { ModelRuntime } from "./providers.ts";
import {
  type AnswerInput,
  answerForModel,
  type GradedAnswer,
  gradeAnswer,
  QUESTION_TOOLS,
  questionPosedThisTurn,
  quizTool,
} from "./quiz.ts";
import { questionFromCall, recoverRecord } from "./recovery.ts";
import type { QuestionEvent, StreamEvent } from "./schemas.ts";
import type { QuestionRecord, SessionRecord, SessionStore } from "./store.ts";

export interface SessionOptions {
  /** Scripted faux replies; one is taken for every model request. */
  replies: () => FauxResponseStep;
  /** Omit for scripted offline tests. One real model serves all roles. */
  runtime?: ModelRuntime;
  store: SessionStore;
  tokensPerSecond?: number;
  /** Executable tools; default the teach phase's. Ticket 06's crash tests add a slow one. */
  // biome-ignore lint/suspicious/noExplicitAny: Agent's own tools type is AgentTool<any>[].
  tools?: AgentTool<any>[];
}

/** The teach phase's executable tools. Reload checks them against the record's declarations. */
const TEACH_TOOLS = [quizTool];

export type AnswerOutcome =
  | { status: 200; answer: GradedAnswer; question: QuestionRecord }
  | { status: 400 | 404 | 409; error: string };

/**
 * One session. Each turn builds a fresh agent from the saved record; every
 * message is written to the record at its message_end (listeners are awaited),
 * so the learner's message is on disk before the model stream starts.
 */
export class Session {
  readonly events = new EventEmitter<{ event: [StreamEvent] }>();
  readonly id: string;
  private readonly faux: ReturnType<typeof fauxProvider>;
  private readonly models: ModelRuntime["models"];
  private readonly options: SessionOptions;
  private record: SessionRecord | undefined;
  private loading: Promise<SessionRecord> | undefined;
  private running = false;
  private asked: QuestionRecord[] = [];

  constructor(id: string, options: SessionOptions) {
    this.id = id;
    this.options = options;
    this.faux = fauxProvider(
      options.tokensPerSecond === undefined
        ? {}
        : { tokensPerSecond: options.tokensPerSecond }
    );
    if (options.runtime) {
      this.models = options.runtime.models;
    } else {
      const models = createModels();
      models.setProvider(this.faux.provider);
      this.models = models;
    }
  }

  /** True from the moment a turn is accepted until its run has settled. */
  get busy(): boolean {
    return this.running;
  }

  /** Loads the record once; overlapping first requests share the same load. */
  load(): Promise<SessionRecord> {
    this.loading ??= this.options.store
      .load(this.id)
      .then(async (loaded) => {
        const record = loaded ?? this.options.store.create(this.id);
        // Ticket 06: close calls a crash left hanging, before anything reads the record.
        const recovery = recoverRecord(record);
        if (recovery.closed.length > 0 || recovery.reposed.length > 0) {
          await this.options.store.save(record);
        }
        this.record = record;
        return record;
      })
      .catch((error: unknown) => {
        this.loading = undefined;
        throw error;
      });
    return this.loading;
  }

  pendingQuestions(): QuestionRecord[] {
    return (this.record?.questions ?? []).filter((q) => !q.answer);
  }

  /** Starts a turn for a learner message. Call after load(); `busy` is true on return. */
  send(text: string): void {
    const record = this.mustRecord();
    const user: AgentMessage = {
      content: text,
      role: "user",
      timestamp: Date.now(),
    };
    const isNew = record.messages.length === 0;
    this.start((agent) =>
      agent.prompt(isNew ? [initialSystemMessage(), user] : [user])
    );
  }

  /** Saves the learner's answer, then sends it on as the quiz call's tool result. */
  async answer(toolCallId: string, input: AnswerInput): Promise<AnswerOutcome> {
    const record = await this.load();
    const question = record.questions.find((q) => q.toolCallId === toolCallId);
    if (!question) {
      return { error: "no such question", status: 404 };
    }
    if (question.answer) {
      return { error: "question already answered", status: 409 };
    }
    if (this.running) {
      return { error: "a turn is already running", status: 409 };
    }
    const graded = gradeAnswer(
      question.options,
      question.correctValues,
      question.multiSelect,
      input
    );
    if (typeof graded === "string") {
      return { error: graded, status: 400 };
    }
    this.running = true;
    try {
      question.answer = graded;
      const result: ToolResultMessage = {
        content: [
          {
            text: JSON.stringify(answerForModel(question.options, graded)),
            type: "text",
          },
        ],
        details: { ...graded, tool: "quiz" },
        isError: false,
        role: "toolResult",
        timestamp: Date.now(),
        toolCallId,
        toolName: question.tool,
      };
      record.messages.push(result);
      await this.options.store.save(record);
    } catch (error) {
      this.running = false;
      throw error;
    }
    if (this.pendingQuestions().length > 0) {
      // Another question from the same assistant message is still open.
      this.running = false;
    } else {
      this.start((agent) => agent.continue(), true);
    }
    return { answer: graded, question, status: 200 };
  }

  /** The question event the SSE stream carries; it never includes the answer or explanation. */
  static questionEvent(question: QuestionRecord): QuestionEvent {
    return {
      multiSelect: question.multiSelect,
      options: question.options,
      question: question.question,
      questionType: question.questionType,
      toolCallId: question.toolCallId,
      type: "question",
      ...(question.details === undefined ? {} : { details: question.details }),
    };
  }

  private mustRecord(): SessionRecord {
    if (!this.record) {
      throw new Error("session not loaded");
    }
    return this.record;
  }

  private start(run: (agent: Agent) => Promise<void>, preset = false): void {
    if (this.running && !preset) {
      throw new Error("a turn is already running");
    }
    this.running = true;
    this.asked = [];
    let agent: Agent;
    try {
      agent = this.buildAgent();
    } catch (error) {
      this.running = false;
      throw error;
    }
    // The turn's state is owned by events: agent_start here, agent_end once the run has settled.
    this.emit({ type: "agent_start" });
    run(agent)
      .catch((error: unknown) => {
        this.emit({ message: String(error), type: "error" });
      })
      .finally(() => {
        this.running = false;
        // Sent after the run has settled, so an answer can never race the run.
        for (const question of this.asked) {
          this.emit(Session.questionEvent(question));
        }
        this.emit({ type: "agent_end" });
      });
  }

  private buildAgent(): Agent {
    const record = this.mustRecord();
    const tools = this.options.tools ?? TEACH_TOOLS;
    if (record.messages.length > 0) {
      // A1: executable tools must equal the record's declared tools, by name and declaration.
      const declared = getCurrentTools(record.messages);
      const mismatch =
        declared.length !== tools.length ||
        declared.some((declaration) => {
          const tool = tools.find((t) => t.name === declaration.name);
          return !(tool && declarationsEqual(declaration, tool));
        });
      if (mismatch) {
        throw new Error(
          `record declares tools [${declared.map((t) => t.name).join(", ")}], executable [${tools.map((t) => t.name).join(", ")}]`
        );
      }
    }
    const agent = new Agent({
      finishTurn: (turn) =>
        questionPosedThisTurn(turn) ? { action: "end" } : undefined,
      initialState: {
        messages: record.messages,
        model: this.options.runtime?.model ?? this.faux.getModel(),
        thinkingLevel: "off",
        // A new record has no leading system message yet; empty tools here keep
        // Agent from inventing one. The tools are set below and declared on the
        // system message passed to prompt().
        tools: [],
      },
      prepareRequest: () => {
        if (!this.options.runtime) {
          this.faux.appendResponses([this.options.replies()]);
        }
      },
      streamFn: (model, context, options) =>
        this.models.streamSimple(model, context, {
          ...options,
          maxTokens: 2048,
          sessionId: this.id,
        }),
    });
    agent.state.tools = tools;
    agent.subscribe((event) => this.onAgentEvent(event));
    return agent;
  }

  private async onAgentEvent(event: AgentEvent): Promise<void> {
    if (
      event.type === "message_update" &&
      event.assistantMessageEvent.type === "text_delta"
    ) {
      this.emit({
        delta: event.assistantMessageEvent.delta,
        type: "text_delta",
      });
      return;
    }
    if (event.type !== "message_end") {
      return;
    }
    const record = this.mustRecord();
    const { message } = event;
    if (
      message.role === "toolResult" &&
      QUESTION_TOOLS.includes(message.toolName) &&
      !message.isError
    ) {
      // The placeholder result: a loop device, never a record fact. The
      // record ends at the unanswered call and holds the pending question.
      const question = this.questionFor(record, message.toolCallId);
      record.questions.push(question);
      this.asked.push(question);
      await this.options.store.save(record);
      return;
    }
    record.messages.push(message);
    await this.options.store.save(record);
    if (message.role === "assistant") {
      if (message.stopReason === "error" || message.stopReason === "aborted") {
        this.emit({
          message: message.errorMessage ?? message.stopReason,
          type: "error",
        });
      }
      const text = message.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("");
      this.emit({ text, type: "message_end" });
    }
  }

  private questionFor(
    record: SessionRecord,
    toolCallId: string
  ): QuestionRecord {
    // The newest call with this id: ids can repeat across turns.
    const call = record.messages
      .filter((m): m is AssistantMessage => m.role === "assistant")
      .flatMap((m) => m.content)
      .reverse()
      .find((block) => block.type === "toolCall" && block.id === toolCallId);
    if (call?.type !== "toolCall") {
      throw new Error(`no tool call ${toolCallId} in the record`);
    }
    // Shared with recovery: the record keeps the raw arguments, re-validated as execution did.
    const question = questionFromCall(call);
    if (!question) {
      throw new Error(`quiz call ${toolCallId} does not validate`);
    }
    return question;
  }

  private emit(event: StreamEvent): void {
    this.events.emit("event", event);
  }
}

/**
 * Scripted teach turns for manual and smoke runs: a learner message gets a
 * short lead-in and a quiz (predict first, then check, alternating); an
 * answer gets a reply that reads it back.
 */
export function teachReplies(): FauxResponseStep {
  return (context) => {
    const last = context.messages.at(-1);
    if (last?.role === "toolResult") {
      const answer = JSON.parse(
        last.content.map((c) => (c.type === "text" ? c.text : "")).join("")
      ) as {
        answers?: { label: string }[];
        confidence?: number;
        correct?: boolean;
        dontKnow?: boolean;
        thinking?: string;
      };
      const picked = answer.dontKnow
        ? '"I don\'t know"'
        : (answer.answers ?? []).map((a) => `"${a.label}"`).join(" and ");
      const verdict = answer.dontKnow
        ? "That's a genuine gap, not a wrong answer."
        : `That is ${answer.correct ? "right" : "not right"}, at ${answer.confidence}% confidence.`;
      const thinking = answer.thinking
        ? ` Your thinking: "${answer.thinking}".`
        : "";
      return fauxAssistantMessage(
        `You picked ${picked}. ${verdict}${thinking} This reply comes from the faux provider, as the next turn after your answer.`
      );
    }
    const asked = context.messages.filter(
      (m) =>
        m.role === "assistant" &&
        m.content.some((c) => c.type === "toolCall" && c.name === "quiz")
    ).length;
    const type = asked % 2 === 0 ? "predict" : "check";
    return fauxAssistantMessage(
      [
        fauxText(
          type === "predict"
            ? "Before the stampede itself, one prediction about a cache entry expiring under load."
            : "When the hot key expires, every request that misses goes to the database at once. That burst is the stampede."
        ),
        fauxToolCall(
          "quiz",
          {
            correctAnswer: "many",
            explanation:
              "Every request that arrives between the expiry and the first refill misses, so each one queries the database.",
            options: [
              { label: "One query, the first miss", value: "one" },
              { label: "One query per concurrent miss", value: "many" },
              { label: "No queries until the TTL resets", value: "none" },
            ],
            question:
              "A hot key with 500 requests/s expires. Refilling it takes 200 ms. How many database queries for that key run before the refill lands?",
            type,
          },
          { id: `quiz-${Date.now()}` }
        ),
      ],
      { stopReason: "toolUse" }
    );
  };
}
