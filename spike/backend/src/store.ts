import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AgentMessage } from "@earendil-works/pi-agent-core";
import type { GradedAnswer, QuizOption } from "./quiz.ts";

/** One question the agent asked, with the learner's answer once given (spec §8). */
export interface QuestionRecord {
  answer?: GradedAnswer;
  askedAt: string;
  correctValues: string[];
  details?: string;
  explanation: string;
  multiSelect: boolean;
  /** Display order (shuffled by tool call id). */
  options: QuizOption[];
  question: string;
  questionType: "predict" | "check";
  tool: "quiz";
  toolCallId: string;
}

/**
 * The session record, `<labs>/<lab>/sessions/<id>.json` (spec §8). The
 * transcript holds pi-ai messages; system messages are the phase events. A
 * pending question is an assistant tool call with no result in `messages`
 * and a `questions` entry with no `answer`.
 */
export interface SessionRecord {
  createdAt: string;
  id: string;
  lab: string;
  messages: AgentMessage[];
  phase: "teach";
  questions: QuestionRecord[];
  updatedAt: string;
  version: 1;
}

const SESSION_ID = /^[A-Za-z0-9_-]{1,100}$/u;

export function isValidSessionId(id: string): boolean {
  return SESSION_ID.test(id);
}

/** Reads and writes session records under a configurable labs directory. */
export class SessionStore {
  readonly labsDir: string;
  readonly lab: string;

  constructor(labsDir: string, lab: string) {
    this.labsDir = labsDir;
    this.lab = lab;
  }

  dir(): string {
    return join(this.labsDir, this.lab, "sessions");
  }

  path(id: string): string {
    if (!isValidSessionId(id)) {
      throw new Error(`invalid session id: ${id}`);
    }
    return join(this.dir(), `${id}.json`);
  }

  async load(id: string): Promise<SessionRecord | undefined> {
    try {
      return JSON.parse(await readFile(this.path(id), "utf8")) as SessionRecord;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
  }

  create(id: string): SessionRecord {
    const now = new Date().toISOString();
    return {
      createdAt: now,
      id,
      lab: this.lab,
      messages: [],
      phase: "teach",
      questions: [],
      updatedAt: now,
      version: 1,
    };
  }

  /** Writes the whole record: temp file, then rename, so a crash leaves the old or the new file. */
  async save(record: SessionRecord): Promise<void> {
    record.updatedAt = new Date().toISOString();
    await mkdir(this.dir(), { recursive: true });
    const target = this.path(record.id);
    const temp = `${target}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(record, null, 2)}\n`);
    await rename(temp, target);
  }
}
