import type { StreamEvent } from "@learning-harness/contract";
import type { SessionFeed } from "./index.ts";

/** A reader that falls this far behind is closed, so it can reconnect for a fresh snapshot. */
const BACKLOG_LIMIT = 4096;

const finished: IteratorResult<StreamEvent> = { done: true, value: undefined };

/** Delivery never waits for the reader: `push` only appends, so a slow reader cannot hold up a save. */
export class Subscriber implements SessionFeed {
  readonly #backlog: StreamEvent[] = [];
  readonly #floor: number;
  readonly #onClose: (subscriber: Subscriber) => void;
  #reader: ((result: IteratorResult<StreamEvent>) => void) | undefined;
  #state: "open" | "closed" = "open";

  constructor(floor: number, onClose: (subscriber: Subscriber) => void) {
    this.#floor = floor;
    this.#onClose = onClose;
  }

  /** Events of revisions the snapshot already holds are dropped. */
  push(event: StreamEvent): void {
    if (
      this.#state === "closed" ||
      (event.type === "message_end" && event.revision <= this.#floor)
    ) {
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
