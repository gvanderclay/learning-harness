import type { TranscriptEntry } from "./index.ts";

/** A local saved-opening projection, never a generated title or a replacement goal. */
export function learningTitle(entries: readonly TranscriptEntry[]): string {
  for (const entry of entries) {
    if (entry.kind !== "user" || entry.origin !== "learner") {
      continue;
    }
    const { content } = entry.message;
    const text = (
      typeof content === "string"
        ? content
        : content
            .flatMap((block) => (block.type === "text" ? [block.text] : []))
            .join("")
    )
      .trim()
      .replace(/\s+/gu, " ");
    if (text) {
      return [...text].slice(0, 120).join("");
    }
  }
  return "New learning";
}
