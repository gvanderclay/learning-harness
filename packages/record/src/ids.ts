import { createHash } from "node:crypto";
import type { CommandId, SessionId, TurnId } from "./index.ts";

const sessionIdPattern = /^(?:learning_)?[0-9a-f]{32}$/u;
const turnPrefix = "turn:";

export function isSessionId(value: string): value is SessionId {
  return sessionIdPattern.test(value);
}

export function isCommandId(value: string): value is CommandId {
  return value.length > 0;
}

export function isTurnId(value: string): value is TurnId {
  return value.startsWith(turnPrefix) && value.length > turnPrefix.length;
}

export function sessionIdFor(lab: string, createId: string): SessionId {
  const id = createHash("sha256")
    .update(JSON.stringify([lab, createId]))
    .digest("hex")
    .slice(0, 32);
  if (!isSessionId(id)) {
    throw new Error("A sha256 prefix is always a session id.");
  }
  return id;
}

/** Canonical creation identity, shared with the native durable Start intent. */
export function learningSessionIdFor(createId: string): SessionId {
  const id = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", createId]))
    .digest("hex")
    .slice(0, 32)}`;
  if (!isSessionId(id)) {
    throw new Error("A tagged sha256 prefix is always a session id.");
  }
  return id;
}

export function turnFor(command: CommandId): TurnId {
  const id = `${turnPrefix}${command}`;
  if (!isTurnId(id)) {
    throw new Error("A command id is never empty.");
  }
  return id;
}
