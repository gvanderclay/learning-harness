import type { StreamEvent } from "@learning-harness/contract";
import type { SessionFeed } from "./index.ts";

const BACKLOG_LIMIT = 4096;

const finished: IteratorResult<StreamEvent> = { done: true, value: undefined };

export class Subscriber implements SessionFeed {
  readonly #backlog: StreamEvent[] = [];
  readonly #snapshotRevision: number;
  readonly #onClose: (subscriber: Subscriber) => void;
  #reader: ((result: IteratorResult<StreamEvent>) => void) | undefined;
  #state: "open" | "closed" = "open";

  constructor(
    snapshotRevision: number,
    onClose: (subscriber: Subscriber) => void
  ) {
    this.#snapshotRevision = snapshotRevision;
    this.#onClose = onClose;
  }

  push(event: StreamEvent): void {
    if (this.#state === "closed" || this.#alreadyInSnapshot(event)) {
      return;
    }
    const reader = this.#reader;
    if (reader) {
      this.#reader = undefined;
      reader({ done: false, value: event });
      return;
    }
    if (this.#backlog.length >= BACKLOG_LIMIT) {
      this.close();
      return;
    }
    this.#backlog.push(event);
  }

  #alreadyInSnapshot(event: StreamEvent): boolean {
    return (
      (event.type === "message_end" || event.type === "queued_steers") &&
      event.revision <= this.#snapshotRevision
    );
  }

  close = (): void => {
    if (this.#state === "closed") {
      return;
    }
    this.#state = "closed";
    this.#onClose(this);
    const reader = this.#reader;
    this.#reader = undefined;
    reader?.(finished);
  };

  get events(): AsyncIterable<StreamEvent> {
    return {
      [Symbol.asyncIterator]: () => ({
        next: () => this.#next(),
        return: () => {
          this.close();
          return Promise.resolve(finished);
        },
      }),
    };
  }

  #next(): Promise<IteratorResult<StreamEvent>> {
    const next = this.#backlog.shift();
    if (next) {
      return Promise.resolve({ done: false, value: next });
    }
    if (this.#state === "closed") {
      return Promise.resolve(finished);
    }
    return new Promise((resolve) => {
      this.#reader = resolve;
    });
  }
}
