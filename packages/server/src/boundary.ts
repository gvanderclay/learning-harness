import type { CommandWire } from "@learning-harness/contract";
import type { Command, Sessions } from "@learning-harness/session";
import { Type } from "typebox";
import { Value } from "typebox/value";

const sessionPattern = /^learning_[0-9a-f]{32}$/u;
const occurrence = Type.Tuple([
  Type.String({ minLength: 1 }),
  Type.Integer({ minimum: 0 }),
]);

export function isSessionId(
  value: string
): value is Parameters<Sessions["open"]>[0] {
  return sessionPattern.test(value);
}

function isCommandId(value: string): value is Command["id"] {
  return value.length > 0 && value.length <= 200;
}

type AnswerAction = Extract<Command["action"], { kind: "answer" }>;

function isQuestionId(value: string): value is AnswerAction["question"] {
  try {
    const decoded: unknown = JSON.parse(value);
    return (
      Value.Check(occurrence, decoded) && JSON.stringify(decoded) === value
    );
  } catch {
    return false;
  }
}

export function commandFromWire(value: CommandWire): Command | undefined {
  if (!isCommandId(value.id)) {
    return;
  }
  const { action } = value;
  switch (action.kind) {
    case "answer":
      return isQuestionId(action.question)
        ? { action: { ...action, question: action.question }, id: value.id }
        : undefined;
    case "dismiss-steer":
    case "message":
    case "continue":
    case "use-lab":
      return { action, id: value.id };
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}
