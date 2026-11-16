import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Message } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@learning-harness/models";
import { Value } from "typebox/value";
import { referenceSpan } from "./chapter-material.ts";
import type { Chapter, Lesson } from "./chapter-schema.ts";
import { type Joined, type Joining, JoinSchema } from "./join-schema.ts";
import { modelCall } from "./model-call.ts";
import { dataBlock } from "./outline.ts";
import { approvedPlan, required } from "./required.ts";
import type { Build } from "./schema.ts";
import { atomicWrite, sha256 } from "./storage.ts";

/** Tokens the joining model can take in one request: its context window less its
 * largest reply (decision §68). Compared with the builder's bytes/4 estimate, not a
 * tokenizer count. */
export const joinPacketTokens = (model: ModelRuntime["model"]) =>
  model.contextWindow - model.maxTokens;
export interface CourseLesson {
  buildsOn: string[];
  chapter: number;
  checked: Chapter["lessons"][number];
  continues: string | null;
  id: string;
  number: number;
  part: string;
}
export function courseParts(build: Build) {
  const plan = build.approvedPlan;
  if (!plan) {
    throw new Error("Joining needs an approved plan.");
  }
  return plan.scope
    .flatMap((part, i) =>
      part.inScope
        ? [
            {
              description: part.reason,
              id: `part-${i + 1}`,
              name: part.part,
              source: part.source,
              units: part.units,
            },
          ]
        : []
    )
    .sort(
      (a, b) =>
        Number(
          b.units.some((id) =>
            build.units.some(
              (u) =>
                u.id === id &&
                u.source === plan.backbone.source &&
                u.path === plan.backbone.path
            )
          )
        ) -
        Number(
          a.units.some((id) =>
            build.units.some(
              (u) =>
                u.id === id &&
                u.source === plan.backbone.source &&
                u.path === plan.backbone.path
            )
          )
        )
    );
}
function covers(lesson: Lesson, unit: Build["units"][number]) {
  return lesson.references.some((ref) => {
    const span = referenceSpan(ref);
    return (
      span &&
      ref.source === unit.source &&
      ref.path === unit.path &&
      span.start <= unit.end &&
      span.end >= unit.start
    );
  });
}
export function initialLessons(
  build: Build,
  chapters: Chapter[]
): CourseLesson[] {
  const parts = courseParts(build);
  return chapters
    .toSorted((a, b) => a.chapter - b.chapter)
    .flatMap((chapter) =>
      chapter.lessons.map((checked, i) => {
        const part = parts.find((p) =>
          build.units.some(
            (u) => p.units.includes(u.id) && covers(checked.lesson, u)
          )
        );
        if (!part) {
          throw new Error(
            `Chapter ${chapter.chapter} lesson ${i + 1} has no in-scope part.`
          );
        }
        return {
          buildsOn: [],
          chapter: chapter.chapter,
          checked: structuredClone(checked),
          continues:
            checked.lesson.lab.type === "lab" &&
            checked.lesson.lab.continues !== null
              ? `c${chapter.chapter}-l${checked.lesson.lab.continues}`
              : null,
          id: `c${chapter.chapter}-l${i + 1}`,
          number: i + 1,
          part: part.id,
        };
      })
    );
}
export function pathOrder(build: Build, lessons: CourseLesson[]) {
  const milestones = approvedPlan(build).level.milestones.map((m) => m.id);
  const parts = courseParts(build).map((p) => p.id);
  return lessons.toSorted(
    (a, b) =>
      milestones.indexOf(a.checked.lesson.milestone.id) -
        milestones.indexOf(b.checked.lesson.milestone.id) ||
      parts.indexOf(a.part) - parts.indexOf(b.part) ||
      a.chapter - b.chapter ||
      a.number - b.number
  );
}
export const joinFingerprint = (build: Build, chapters: Chapter[]) =>
  sha256(
    JSON.stringify([
      build.approvedPlan,
      chapters,
      build.skippedChapters,
      build.ended,
    ])
  );
function repeatProblems(value: Joining, original: CourseLesson[]): string[] {
  const byId = new Map(original.map((l) => [l.id, l]));
  const problems: string[] = [];
  const removed = new Set<string>();
  for (const repeat of value.repeats) {
    const from = byId.get(repeat.removed);
    const to = byId.get(repeat.kept);
    if (
      !(from && to) ||
      repeat.removed === repeat.kept ||
      removed.has(repeat.removed)
    ) {
      problems.push(
        "Each repeat must name two different existing lessons and remove a lesson only once."
      );
      continue;
    }
    removed.add(repeat.removed);
    if (from.checked.failedCheck) {
      problems.push(
        `Repeat ${repeat.removed}: retain failed-check lessons for explicit review rather than removing them.`
      );
    }
    const outcomes = repeat.coverage.map((c) => c.outcome);
    if (
      outcomes.length !== from.checked.lesson.outcomes.length ||
      new Set(outcomes).size !== outcomes.length ||
      outcomes.some((n) => n > from.checked.lesson.outcomes.length) ||
      repeat.coverage.some(
        (c) => c.keptOutcome > to.checked.lesson.outcomes.length
      )
    ) {
      problems.push(
        `Repeat ${repeat.removed}: cover every original outcome exactly once with a kept outcome; outcome wording cannot change.`
      );
    }
    if (from.checked.lesson.milestone.id !== to.checked.lesson.milestone.id) {
      problems.push(
        "Repeats must have the same milestone; retain distinct depth."
      );
    }
    // Prefer the backbone/earlier source's lesson, never erase its place.
    if (original.indexOf(to) >= original.indexOf(from)) {
      problems.push("Keep the earlier source lesson when removing a repeat.");
    }
  }
  if (value.repeats.some((r) => removed.has(r.kept))) {
    problems.push(
      "A repeat's kept lesson must stay in the course; no removal chains."
    );
  }
  return problems;
}
function entryProblems(
  value: Joining,
  build: Build,
  original: CourseLesson[]
): string[] {
  const problems: string[] = [];
  const byId = new Map(original.map((l) => [l.id, l]));
  const removed = new Set(value.repeats.map((r) => r.removed));
  const kept = original.filter((l) => !removed.has(l.id));
  const entries = new Map(value.lessons.map((l) => [l.id, l]));
  if (
    entries.size !== value.lessons.length ||
    entries.size !== kept.length ||
    kept.some((l) => !entries.has(l.id)) ||
    value.lessons.some((l) => !byId.has(l.id) || removed.has(l.id))
  ) {
    problems.push(
      "Account for every lesson exactly once, kept or repeated; no lesson or unit may silently disappear."
    );
  }
  const parts = courseParts(build);
  for (const entry of value.lessons) {
    if (!parts.some((p) => p.id === entry.part)) {
      problems.push(`Unknown part ${entry.part}.`);
    }
    for (const id of [
      ...entry.buildsOn,
      ...(entry.continues ? [entry.continues] : []),
    ]) {
      if (id === entry.id || !entries.has(id)) {
        problems.push(
          `Lesson ${entry.id}: link must name another kept lesson.`
        );
      }
    }
    if (
      entry.continues &&
      (byId.get(entry.id)?.checked.lesson.lab.type !== "lab" ||
        byId.get(entry.continues)?.checked.lesson.lab.type !== "lab")
    ) {
      problems.push("Lab continuation requires two lessons with labs.");
    }
  }
  problems.push(
    ...value.attachments.flatMap((a) =>
      !(byId.has(a.from) && entries.has(a.to)) || a.from === a.to
        ? [
            "Attachments must name an existing donor and a different kept recipient.",
          ]
        : []
    )
  );
  return problems;
}
function moveProblems(
  value: Joining,
  build: Build,
  original: CourseLesson[]
): string[] {
  const problems: string[] = [];
  const byId = new Map(original.map((l) => [l.id, l]));
  const kept = original.filter(
    (l) => !value.repeats.some((r) => r.removed === l.id)
  );
  const entries = new Map(value.lessons.map((l) => [l.id, l]));
  const parts = courseParts(build);
  const base = pathOrder(build, kept);
  const moved = new Set<string>();
  for (const move of value.moves) {
    const lesson = byId.get(move.lesson);
    const after = byId.get(move.after);
    const entry = entries.get(move.lesson);
    if (
      !(lesson && after && entry && entries.has(move.after)) ||
      moved.has(move.lesson) ||
      !entry.buildsOn.includes(move.after) ||
      base.findIndex((l) => l.id === move.after) <=
        base.findIndex((l) => l.id === move.lesson) ||
      lesson.checked.lesson.milestone.id !== after.checked.lesson.milestone.id
    ) {
      problems.push(
        "Move only a kept lesson that builds on a later-listed lesson in the same milestone, once, with a reason."
      );
    }
    moved.add(move.lesson);
  }
  for (const entry of value.lessons) {
    const old = byId.get(entry.id);
    if (old && entry.part !== old.part && !moved.has(entry.id)) {
      // Non-backbone additions can be assigned to a matching backbone part without a source-order move.
      const oldPart = parts.find((p) => p.id === old.part);
      const { backbone } = approvedPlan(build);
      if (
        oldPart?.units.some((id) =>
          build.units.some(
            (u) =>
              u.id === id &&
              u.source === backbone.source &&
              u.path === backbone.path
          )
        )
      ) {
        problems.push(
          `Lesson ${entry.id}: changing a backbone part needs a justified move.`
        );
      }
    }
  }
  return problems;
}
export function joiningProblems(
  value: Joining,
  build: Build,
  chapters: Chapter[]
): string[] {
  const original = initialLessons(build, chapters);
  const problems = [
    ...repeatProblems(value, original),
    ...entryProblems(value, build, original),
    ...moveProblems(value, build, original),
  ];
  if (!problems.length) {
    const applied = applyJoining(build, chapters, value);
    problems.push(...groupProblems(build, applied));
    for (const [i, lesson] of applied.entries()) {
      for (const id of [
        ...lesson.buildsOn,
        ...(lesson.continues ? [lesson.continues] : []),
      ]) {
        if (applied.findIndex((l) => l.id === id) >= i) {
          problems.push(
            `Lesson ${lesson.id}: builds-on and lab links must point earlier in the recommended milestone/part path; supply a valid move or omit an unsupported link.`
          );
        }
      }
    }
  }
  return problems;
}
function groupProblems(build: Build, lessons: CourseLesson[]): string[] {
  const milestones = approvedPlan(build).level.milestones.map((m) => m.id);
  const parts = courseParts(build).map((p) => p.id);
  const group = (l: CourseLesson) =>
    milestones.indexOf(l.checked.lesson.milestone.id) * parts.length +
    parts.indexOf(l.part);
  return lessons.some(
    (l, i) => i > 0 && group(l) < group(required(lessons[i - 1]))
  )
    ? [
        "Moves must preserve milestone order and part order within each milestone. Assign a cross-part moved lesson to its prerequisite’s part.",
      ]
    : [];
}
export function applyJoining(
  build: Build,
  chapters: Chapter[],
  value: Joining
): CourseLesson[] {
  const original = initialLessons(build, chapters);
  const byId = new Map(original.map((l) => [l.id, l]));
  const entries = new Map(value.lessons.map((l) => [l.id, l]));
  const originalRefs = new Map(
    original.map((l) => [l.id, structuredClone(l.checked.lesson.references)])
  );
  const attach = (from: string, to: string) => {
    const donor = required(byId.get(from));
    const target = required(byId.get(to));
    const refs = target.checked.lesson.references;
    for (const ref of required(originalRefs.get(from))) {
      if (!refs.some((r) => JSON.stringify(r) === JSON.stringify(ref))) {
        refs.push(structuredClone(ref));
      }
    }
    if (donor.checked.failedCheck) {
      target.checked.failedCheck = [
        target.checked.failedCheck,
        `Attached lesson “${donor.checked.lesson.title.text}”: ${donor.checked.failedCheck}`,
      ]
        .filter(Boolean)
        .join("\n");
    }
  };
  for (const r of value.repeats) {
    attach(r.removed, r.kept);
  }
  for (const a of value.attachments) {
    attach(a.from, a.to);
  }
  const lessons = pathOrder(
    build,
    original
      .filter((l) => entries.has(l.id))
      .map((l) => ({
        ...l,
        ...required(entries.get(l.id)),
      }))
  );
  for (const move of value.moves) {
    const i = lessons.findIndex((l) => l.id === move.lesson);
    const [lesson] = lessons.splice(i, 1);
    if (lesson) {
      lessons.splice(
        lessons.findIndex((l) => l.id === move.after) + 1,
        0,
        lesson
      );
    }
  }
  return lessons;
}
export async function runJoining(input: {
  root: string;
  build: Build;
  chapters: Chapter[];
  runtime: ModelRuntime;
  save: () => Promise<void>;
  signal?: AbortSignal;
  onActivity?: (line: string) => void;
}): Promise<Joined> {
  const run = `join-${randomUUID()}`;
  const started = Date.now();
  const packet = {
    goal: input.build.goal,
    lessons: pathOrder(
      input.build,
      initialLessons(input.build, input.chapters)
    ).map((l) => ({
      chapter: l.chapter,
      continues: l.continues,
      failedCheck: l.checked.failedCheck,
      id: l.id,
      part: l.part,
      ...l.checked.lesson,
      sources: l.checked.lesson.references.map(({ source, path }) => ({
        path,
        source,
      })),
    })),
    milestones: approvedPlan(input.build).level.milestones,
    parts: courseParts(input.build),
  };
  const tokens = Math.ceil(Buffer.byteLength(JSON.stringify(packet)) / 4);
  const room = joinPacketTokens(input.runtime.model);
  if (tokens > room) {
    throw new Error(
      `Joining packet is an estimated ${tokens} tokens; ${input.runtime.model.provider}/${input.runtime.model.id} takes ${room} in one request. Nothing was truncated or sent. Choose a planning model with a larger context window, or reduce the approved scope in a new build.`
    );
  }
  const messages: Message[] = [
    {
      content: dataBlock(run, "ALL LESSONS", packet),
      role: "user",
      timestamp: Date.now(),
    },
  ];
  const prompt = await readFile(
    new URL("../prompts/join.md", import.meta.url),
    "utf8"
  );
  let failure: string | undefined;
  try {
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      input.signal?.throwIfAborted();
      input.onActivity?.(`Joining lessons, request ${attempt + 1}`);
      const reply = await modelCall({
        ...input,
        messages,
        priced: input.build.models.planning,
        run,
        systemPrompt: prompt,
        tools: [
          {
            description:
              "Submit the complete joining decisions. Code applies them without rewriting lessons.",
            name: "finish_joining",
            parameters: JoinSchema,
          },
        ],
      });
      messages.push(reply);
      const calls = reply.content.filter((b) => b.type === "toolCall");
      const [call] = calls;
      const problems =
        (reply.stopReason === "stop" || reply.stopReason === "toolUse") &&
        calls.length === 1 &&
        call?.name === "finish_joining" &&
        !call.argumentsError &&
        Value.Check(JoinSchema, call.arguments)
          ? joiningProblems(
              call.arguments as Joining,
              input.build,
              input.chapters
            )
          : [
              "Return exactly one complete finish_joining call matching its schema. Do not return rewritten lessons, references or outcomes.",
            ];
      if (!problems.length && call) {
        return {
          at: new Date().toISOString(),
          elapsedMs: Date.now() - started,
          fingerprint: joinFingerprint(input.build, input.chapters),
          result: structuredClone(call.arguments as Joining),
          run,
          version: 1,
        };
      }
      for (const c of calls) {
        messages.push({
          content: [{ text: problems.join("\n"), type: "text" }],
          isError: true,
          role: "toolResult",
          timestamp: Date.now(),
          toolCallId: c.id,
          toolName: c.name,
        });
      }
      if (!calls.length) {
        messages.push({
          content: problems.join("\n"),
          role: "user",
          timestamp: Date.now(),
        });
      }
      if (attempt === 2) {
        throw new Error(
          `Joining invalid after two repairs: ${problems.join("\n")}`
        );
      }
    }
    throw new Error("Unreachable joining request.");
  } catch (error) {
    failure = String(error);
    throw error;
  } finally {
    await input.save();
    await atomicWrite(
      join(input.root, "courses", input.build.course, `${run}.json`),
      `${JSON.stringify({ failure, messages, version: 1 }, null, 2)}\n`
    );
  }
}
