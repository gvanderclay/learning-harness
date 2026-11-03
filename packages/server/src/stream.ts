import type { ServerResponse } from "node:http";
import type { StreamEvent } from "@learning-harness/contract";
import type { SessionFeed } from "@learning-harness/session";

const DRAIN_TIMEOUT_MS = 5000;

function drained(response: ServerResponse): Promise<boolean> {
  return new Promise((resolve) => {
    const finish = (writable: boolean) => {
      clearTimeout(deadline);
      response.off("drain", onDrain);
      response.off("close", onClose);
      resolve(writable);
    };
    const onDrain = () => finish(true);
    const onClose = () => finish(false);
    const deadline = setTimeout(() => {
      response.destroy();
      finish(false);
    }, DRAIN_TIMEOUT_MS);
    response.once("drain", onDrain);
    response.once("close", onClose);
    if (response.destroyed) {
      finish(false);
    }
  });
}

function encodeFrame(event: StreamEvent): string {
  const safe =
    event.type === "error"
      ? { ...event, message: "The session run failed. Reopen before retrying." }
      : event;
  return `event: ${safe.type}\ndata: ${JSON.stringify(safe)}\n\n`;
}

export async function streamFeed(input: {
  readonly feed: SessionFeed;
  readonly response: ServerResponse;
  readonly keepAliveMs: number;
  readonly streams: Set<() => void>;
}): Promise<void> {
  const { feed, response, keepAliveMs, streams } = input;
  const stop = () => {
    feed.close();
    response.destroy();
  };
  streams.add(stop);
  response.once("close", feed.close);
  const keepAlive = setInterval(() => {
    if (!(response.destroyed || response.writableNeedDrain)) {
      response.write(": keep-alive\n\n");
    }
  }, keepAliveMs);
  keepAlive.unref();
  try {
    for await (const event of feed.events) {
      if (response.destroyed) {
        break;
      }
      if (!(response.write(encodeFrame(event)) || (await drained(response)))) {
        break;
      }
    }
  } finally {
    clearInterval(keepAlive);
    streams.delete(stop);
    response.off("close", feed.close);
    feed.close();
    response.end();
  }
}
