import { randomUUID } from "node:crypto";
import type { Command, Session, Sessions } from "@learning-harness/session";

export function fauxLaunchMode(
  args: readonly string[]
): "app" | "test" | "question" | "scroll" | "practice" {
  if (args.length === 0) {
    return "app";
  }
  if (args.length === 1 && args[0] === "--test") {
    return "test";
  }
  if (
    args.length === 2 &&
    args[0] === "--preview" &&
    (args[1] === "question" || args[1] === "scroll" || args[1] === "practice")
  ) {
    return args[1];
  }
  throw new Error(
    "Usage: faux-app.ts [--test | --preview question | --preview scroll | --preview practice]"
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

/** Explicit synthetic learner approval for the same fixed card as a real session. */
export async function approvePreviewLimits(session: Session): Promise<void> {
  const pending = session
    .view()
    .record.questions.find(
      (item) =>
        item.kind === "pending" &&
        item.entry.face.kind === "ask" &&
        item.entry.face.options.some(
          (option) => option.value === "begin-teaching"
        )
    );
  if (pending) {
    await settlePreviewCommand(session, {
      answer: { kind: "submit", values: ["begin-teaching"] },
      kind: "answer",
      question: pending.entry.id,
    });
  }
}
/** Uses ordinary creation, answers and handoff; no fixture record writes. */
export async function preparePracticePreview(
  sessions: Sessions
): Promise<Session["id"]> {
  const source = await sessions.createLearning({
    createId: randomUUID(),
    mechanics: "choice",
  });
  await settlePreviewCommand(source, {
    kind: "message",
    text: "Understand concurrent cache misses.",
  });
  for (let step = 0; step < 8 && !source.view().record.currentPlan; step += 1) {
    const pending = source
      .view()
      .record.questions.find((question) => question.kind === "pending");
    if (!pending) {
      throw new Error("Practice preview source stopped before its plan.");
    }
    const { face } = pending.entry;
    // biome-ignore lint/performance/noAwaitInLoops: each answer depends on the previous saved card.
    await settlePreviewCommand(source, {
      answer: {
        kind: "submit",
        text: "Callers share the outstanding work.",
        values:
          face.kind === "recall"
            ? []
            : face.options
                .filter((option) => option.value === "begin-teaching")
                .concat(
                  face.options.filter(
                    (option) => option.value !== "begin-teaching"
                  )
                )
                .slice(0, 1)
                .map((option) => option.value),
      },
      kind: "answer",
      question: pending.entry.id,
    });
  }
  if (!source.view().record.currentPlan) {
    throw new Error("Practice preview source has no plan.");
  }
  const practice = await sessions.createLearning({
    createId: randomUUID(),
    mechanics: "choice",
    practiceFrom: source.id,
  });
  await settlePreviewCommand(practice, {
    kind: "message",
    text: "Start practice.",
  });
  return practice.id;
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
