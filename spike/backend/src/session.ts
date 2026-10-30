import { EventEmitter } from "node:events";
import { Agent } from "@earendil-works/pi-agent-core";
import {
  createModels,
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai";
import type { StreamEvent } from "./schemas.ts";

export interface SessionOptions {
  /** Scripted faux replies; one is consumed per model request. */
  replies: () => FauxResponseStep;
  tokensPerSecond?: number;
}

/** One agent session; streams its events to any SSE subscribers. */
export class Session {
  readonly events = new EventEmitter<{ event: [StreamEvent] }>();
  private readonly agent: Agent;
  private readonly faux: ReturnType<typeof fauxProvider>;
  private readonly replies: () => FauxResponseStep;

  constructor(options: SessionOptions) {
    this.replies = options.replies;
    this.faux = fauxProvider(
      options.tokensPerSecond === undefined
        ? {}
        : { tokensPerSecond: options.tokensPerSecond }
    );
    const models = createModels();
    models.setProvider(this.faux.provider);
    this.agent = new Agent({
      initialState: {
        model: this.faux.getModel(),
        systemPrompt: "You are a tutor.",
      },
      streamFn: models.streamSimple.bind(models),
    });
    this.agent.subscribe((event) => {
      if (
        event.type === "message_update" &&
        event.assistantMessageEvent.type === "text_delta"
      ) {
        this.emit({
          delta: event.assistantMessageEvent.delta,
          type: "text_delta",
        });
      } else if (
        event.type === "message_end" &&
        event.message.role === "assistant"
      ) {
        const { message } = event;
        if (
          message.stopReason === "error" ||
          message.stopReason === "aborted"
        ) {
          this.emit({
            message: message.errorMessage ?? message.stopReason,
            type: "error",
          });
        }
        const text = message.content
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("");
        this.emit({ text, type: "message_end" });
      } else if (event.type === "agent_end") {
        this.emit({ type: "agent_end" });
      }
    });
  }

  get busy(): boolean {
    return this.agent.state.isStreaming;
  }

  /** Starts a turn and returns at once; `busy` is true from here until the run settles. */
  send(text: string): void {
    this.faux.appendResponses([this.replies()]);
    this.agent.prompt(text).catch((error: unknown) => {
      this.emit({ message: String(error), type: "error" });
    });
  }

  private emit(event: StreamEvent): void {
    this.events.emit("event", event);
  }
}

export function echoReplies(): FauxResponseStep {
  return (context) => {
    const last = context.messages.at(-1);
    const said =
      last?.role === "user"
        ? typeof last.content === "string"
          ? last.content
          : last.content.map((c) => (c.type === "text" ? c.text : "")).join("")
        : "";
    return fauxAssistantMessage(
      `You said: "${said}". This reply comes from the faux provider, streamed a few tokens at a time through Fastify, SSE and the generated Swift client.`
    );
  };
}
