import { randomUUID } from "node:crypto";
import type { Command, Session, Sessions } from "@learning-harness/session";

export function fauxLaunchMode(
  args: readonly string[]
): "app" | "test" | "question" | "scroll" {
  if (args.length === 0) {
    return "app";
  }
  if (args.length === 1 && args[0] === "--test") {
    return "test";
  }
  if (
    args.length === 2 &&
    args[0] === "--preview" &&
    (args[1] === "question" || args[1] === "scroll")
  ) {
    return args[1];
  }
  throw new Error(
    "Usage: faux-app.ts [--test | --preview question | --preview scroll]"
  );
}

function isCommandID(value: string): value is Command["id"] {
  return value.length > 0;
}

/** Normal command acceptance followed by an atomic active-or-settled feed. */
export async function settlePreviewCommand(
  session: Session,
  action: Command["action"],
  timeoutMs = 15_000
): Promise<void> {
  const id = randomUUID();
  if (!isCommandID(id)) {
    throw new Error("Missing preview command ID.");
  }
  const result = await session.submit({ action, id });
  if (result.kind !== "accepted") {
    throw new Error("Preview command was refused.");
  }
  const feed = await session.watch();
  const timer = setTimeout(() => feed.close(), timeoutMs);
  try {
    for await (const event of feed.events) {
      if (event.type !== "agent_end") {
        continue;
      }
      const { record } = session.view();
      if (
        record.turn.kind !== "settled" ||
        record.turn.outcome !== "complete"
      ) {
        throw new Error("Preview turn did not complete.");
      }
      return;
    }
    throw new Error(
      "Preview feed closed or timed out before the question was ready."
    );
  } finally {
    clearTimeout(timer);
    feed.close();
  }
}

export async function prepareQuestionPreview(
  sessions: Sessions,
  timeoutMs = 15_000
): Promise<Session["id"]> {
  const session = await sessions.createLearning({
    createId: randomUUID(),
    mechanics: "choice",
  });
  await settlePreviewCommand(
    session,
    { kind: "message", text: "Start" },
    timeoutMs
  );
  if (
    !session
      .view()
      .record.questions.some(
        (question) =>
          question.kind === "pending" && question.entry.face.kind === "probe"
      )
  ) {
    throw new Error("Preview turn ended without a saved pending probe.");
  }
  return session.id;
}
