import { readdirSync, readFileSync } from "node:fs";
import type { SystemMessage } from "@earendil-works/pi-ai";

// Composition copied from LearnHarness's src/agent/prompt-segments.ts and
// composeInstructions (teacher-agent.ts): base, then the phase's numbered
// files in filename order, then shared/ as a trailing appendix, each trimmed
// and joined with "\n\n---\n\n". pi-ai renders a system message as content
// then sections joined with "\n\n", so the "---\n\n" prefix on each section
// reproduces LearnHarness's joined text exactly.

const dir = new URL("../prompts/", import.meta.url);
const FRAGMENT = /^\d+-.*\.md$/u;
const SEPARATOR = "\n\n---\n\n";

function fragments(sub: string): string[] {
  const folder = new URL(`${sub}/`, dir);
  return readdirSync(folder)
    .filter((file) => FRAGMENT.test(file))
    .sort()
    .map((file) => readFileSync(new URL(file, folder), "utf8").trim());
}

/** Section names sort alphabetically in phase-then-shared order, so key sorting can't reorder them. */
export interface ComposedPrompt {
  base: string;
  phase: string;
  shared: string;
}

export function composeTeachPrompt(): ComposedPrompt {
  return {
    base: readFileSync(new URL("system-prompt.md", dir), "utf8").trim(),
    phase: `---\n\n${fragments("teacher").join(SEPARATOR)}`,
    shared: `---\n\n${fragments("shared").join(SEPARATOR)}`,
  };
}

/** The joined text, as LearnHarness's composeInstructions("teacher") would build it from these files. */
export function joinedTeachPrompt(): string {
  const { base } = composeTeachPrompt();
  return [base, ...fragments("teacher"), ...fragments("shared")].join(
    SEPARATOR
  );
}

/** The leading system message of a new session: the shared base in content; phase and shared appendix as sections. */
export function initialSystemMessage(): SystemMessage {
  const { base, phase, shared } = composeTeachPrompt();
  return {
    content: base,
    role: "system",
    sections: { phase, shared },
    timestamp: Date.now(),
  };
}
