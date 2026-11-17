import { type Static, Type } from "typebox";
import { Value } from "typebox/value";
import { RecordFileError, type TranscriptEntry } from "./index.ts";

export const lessonPacketSchema = Type.Object({
  buildsOn: Type.Array(Type.String()),
  course: Type.String(),
  goal: Type.String(),
  goodPerformance: Type.Union([
    Type.Null(),
    Type.Object({ sentence: Type.String(), text: Type.String() }),
  ]),
  lab: Type.String(),
  lesson: Type.String(),
  material: Type.Array(
    Type.Object({
      hash: Type.String(),
      label: Type.String(),
      text: Type.String(),
    })
  ),
  milestone: Type.Object({
    name: Type.String(),
    sentences: Type.Array(Type.String()),
  }),
  number: Type.String(),
  otherLessons: Type.Array(
    Type.Object({ goal: Type.String(), title: Type.String() })
  ),
  outcomes: Type.Array(Type.String()),
  title: Type.String(),
});
export type LessonPacket = Static<typeof lessonPacketSchema>;

/** Only the app writes this origin; its whole JSON packet is conversation data, not learner input. */
export function courseLesson(
  entries: readonly TranscriptEntry[]
): LessonPacket | undefined {
  const entry = entries.find(
    (item) => item.kind === "user" && item.origin === "lesson-material"
  );
  if (entry?.kind !== "user" || typeof entry.message.content !== "string") {
    return;
  }
  try {
    const packet: unknown = JSON.parse(entry.message.content);
    if (!Value.Check(lessonPacketSchema, packet)) {
      throw new Error("Invalid lesson packet shape.");
    }
    return packet;
  } catch (error) {
    throw new RecordFileError("Invalid saved lesson packet.", { cause: error });
  }
}

export function lessonOutcomeProblem(
  packet: LessonPacket | undefined,
  criteria: readonly { readonly ability?: unknown }[]
): string | undefined {
  if (!packet) {
    return;
  }
  for (const [index, outcome] of packet.outcomes.entries()) {
    if (criteria[index]?.ability !== outcome) {
      return `Outcome ${index + 1} must be exactly ${JSON.stringify(outcome)} in that position.`;
    }
  }
  if (criteria.length !== packet.outcomes.length) {
    return `Extra outcome after outcome ${packet.outcomes.length}: ${JSON.stringify(packet.outcomes.at(-1))}; use exactly ${packet.outcomes.length} criteria.`;
  }
}
