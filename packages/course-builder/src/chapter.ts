import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  AssistantMessage,
  Message,
  Tool,
  ToolResultMessage,
} from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@learning-harness/models";
import type { TSchema } from "typebox";
import { Value } from "typebox/value";
import { chapterImages, imageParts } from "./chapter-images.ts";
import {
  chapterMaterial,
  chapterProblems,
  materialPacket,
  referenceText,
} from "./chapter-material.ts";
import {
  type Chapter,
  type ChapterDraft,
  ChapterDraftSchema,
  type Lesson,
  ReplacementsSchema,
  type Verdict,
  VerdictSchema,
} from "./chapter-schema.ts";
import { modelCall } from "./model-call.ts";
import { dataBlock } from "./outline.ts";
import type { Build } from "./schema.ts";
import { atomicWrite } from "./storage.ts";

interface Input {
  build: Build;
  chapter: number;
  chapters: ModelRuntime;
  checker: ModelRuntime;
  onActivity?: (line: string) => void;
  root: string;
  save: () => Promise<void>;
  signal?: AbortSignal;
}
export const CHAPTER_CHECK_CONCURRENCY = 4;
const finishDescription = (name: string) =>
  name === "finish_chapter"
    ? "Submit every lesson and left-out unit of this chapter for code validation."
    : "Submit all requested replacement lessons, each with its 1-based lesson number, for code validation; other lessons stay unchanged.";
const result = (
  id: string,
  name: string,
  text: string,
  isError: boolean
): ToolResultMessage => ({
  content: [{ text, type: "text" }],
  isError,
  role: "toolResult",
  timestamp: Date.now(),
  toolCallId: id,
  toolName: name,
});
export function verdictReason(verdict: Verdict): string | null {
  const reasons = verdict.outcomes.flatMap((o, i) =>
    o.taught ? [] : [`Outcome ${i + 1}: ${o.reason}`]
  );
  if (!verdict.lab.showsOutcomes) {
    reasons.push(`Lab: ${verdict.lab.reason}`);
  }
  return reasons.length ? reasons.join("\n") : null;
}
function validateReply<T>(
  reply: AssistantMessage,
  name: string,
  schema: TSchema,
  validate: (value: T) => string[]
) {
  const calls = reply.content.filter((b) => b.type === "toolCall");
  const [call] = calls;
  if (
    (reply.stopReason !== "stop" && reply.stopReason !== "toolUse") ||
    calls.length !== 1 ||
    !call
  ) {
    return {
      problems: [
        "Return exactly one final tool call with the complete result; the response must be complete.",
      ],
    };
  }
  if (
    call.name !== name ||
    call.argumentsError ||
    !Value.Check(schema, call.arguments)
  ) {
    return {
      problems: [
        `Invalid ${name} arguments. Follow the tool schema. ${JSON.stringify(Value.Errors(schema, call.arguments))}`,
      ],
    };
  }
  const value = call.arguments as T;
  const problems = validate(value);
  return { problems, value };
}
export async function runChapter(input: Input): Promise<Chapter> {
  const plan = input.build.approvedPlan;
  const chapter = plan?.chapters[input.chapter - 1];
  if (!(plan && chapter)) {
    throw new Error("Select a chapter of an approved plan.");
  }
  const started = Date.now();
  const run = randomUUID();
  const material = await chapterMaterial(
    input.root,
    input.build,
    chapter.units
  );
  const prompt = await readFile(
    new URL("../prompts/chapter.md", import.meta.url),
    "utf8"
  );
  const checkerPrompt = await readFile(
    new URL("../prompts/checker.md", import.meta.url),
    "utf8"
  );
  const images = await chapterImages(
    input.root,
    input.build,
    material,
    [input.chapters, input.checker],
    input.signal
  );
  // Batch replies must not race publication of accounting or transcript snapshots.
  let writes = Promise.resolve();
  const enqueue = (action: () => Promise<void>) => {
    writes = writes.then(action);
    writes.catch(() => undefined);
    return writes;
  };
  const save = () => enqueue(input.save);
  const messages: Message[] = [
    {
      content: [
        {
          text: dataBlock(run, "CHAPTER INPUT", {
            chapter: chapter.title,
            goal: input.build.goal,
            level: plan.level,
            material: materialPacket(material),
          }),
          type: "text",
        },
        ...imageParts(images, input.chapters, "writer", run),
      ],
      role: "user",
      timestamp: Date.now(),
    },
  ];
  const transcript = {
    checker: [] as { messages: Message[]; run: string }[],
    messages,
    version: 1,
  };
  let failure: string | undefined;
  const saveTranscript = () =>
    enqueue(() =>
      atomicWrite(
        join(
          input.root,
          "courses",
          input.build.course,
          `chapter-${input.chapter}-${run}.json`
        ),
        `${JSON.stringify({ ...transcript, ...(failure ? { failure } : {}) }, null, 2)}\n`
      )
    );
  async function request<T>(
    name: string,
    schema: TSchema,
    validate: (value: T) => string[]
  ): Promise<T> {
    const tool: Tool = {
      description: finishDescription(name),
      name,
      parameters: schema,
    };
    // The outline's two structural repairs, separate from the two semantic lesson repairs.
    for (let attempt = 0; attempt <= 2; attempt += 1) {
      input.signal?.throwIfAborted();
      input.onActivity?.(`${name}, request ${attempt + 1}`);
      const reply = await modelCall({
        ...input,
        messages,
        priced: input.build.models.chapters,
        run,
        runtime: input.chapters,
        save,
        systemPrompt: prompt,
        tools: [tool],
      });
      messages.push(reply);
      const calls = reply.content.filter((b) => b.type === "toolCall");
      const { problems, value } = validateReply(reply, name, schema, validate);
      for (const call of calls) {
        messages.push(
          result(
            call.id,
            call.name,
            problems.length ? problems.join("\n") : "Accepted.",
            problems.length > 0
          )
        );
      }
      if (!calls.length) {
        messages.push({
          content: problems.join("\n"),
          role: "user",
          timestamp: Date.now(),
        });
      }
      await saveTranscript();
      if (!problems.length && value !== undefined) {
        // Draft replacements must not rewrite the submitted call in the transcript.
        return structuredClone(value);
      }
      if (attempt === 2) {
        throw new Error(
          `Chapter result invalid after two repairs: ${problems.join("\n")}`
        );
      }
    }
    throw new Error("Unreachable chapter request.");
  }
  async function check(
    lesson: Lesson,
    number: number,
    signal: AbortSignal
  ): Promise<Verdict> {
    const checkRun = `${run}/lesson-${number}/check-${transcript.checker.length + 1}`;
    const checkMessages: Message[] = [
      {
        content: [
          {
            text: dataBlock(run, "LESSON AND REFERENCE TEXT", {
              lesson,
              references: lesson.references.map((ref) => ({
                reference: ref,
                text: referenceText(ref, material),
              })),
            }),
            type: "text",
          },
          ...imageParts(images, input.checker, "checker", run, lesson),
        ],
        role: "user",
        timestamp: Date.now(),
      },
    ];
    transcript.checker.push({ messages: checkMessages, run: checkRun });
    for (let attempt = 0; attempt <= 1; attempt += 1) {
      input.onActivity?.(`Checking lesson ${number}: ${lesson.title.text}`);
      const reply = await modelCall({
        ...input,
        messages: checkMessages,
        priced: input.build.models.checker,
        run: checkRun,
        runtime: input.checker,
        save,
        signal,
        systemPrompt: checkerPrompt,
        tools: [],
      });
      checkMessages.push(reply);
      let verdict: unknown;
      try {
        const text = reply.content
          .flatMap((b) => (b.type === "text" ? [b.text] : []))
          .join("\n");
        verdict = JSON.parse(
          text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)
        );
      } catch {
        /* A malformed response gets the verifier's one structural repair. */
      }
      if (
        reply.stopReason === "stop" &&
        !reply.content.some((b) => b.type === "toolCall") &&
        Value.Check(VerdictSchema, verdict)
      ) {
        const parsed = verdict as Verdict;
        if (
          parsed.outcomes.length === lesson.outcomes.length &&
          (lesson.lab.type === "lab" || parsed.lab.showsOutcomes)
        ) {
          await saveTranscript();
          return parsed;
        }
      }
      checkMessages.push({
        content:
          "The previous reply was not a complete usable verdict. Return only the JSON object, one outcomes entry per lesson outcome in order, and showsOutcomes true when there is no lab.",
        role: "user",
        timestamp: Date.now(),
      });
      await saveTranscript();
    }
    throw new Error(
      `Checker returned no usable verdict for lesson ${number} after one structural repair.`
    );
  }
  try {
    const draft = await request<ChapterDraft>(
      "finish_chapter",
      ChapterDraftSchema,
      (value) => chapterProblems(value, input.build, material)
    );
    const lessons: Chapter["lessons"] = draft.lessons.map((lesson) => ({
      attempts: [],
      failedCheck: null,
      lesson,
    }));
    const lessonAt = (i: number) => {
      const item = lessons[i];
      if (!item) {
        throw new Error(`Missing lesson ${i + 1}.`);
      }
      return item;
    };
    let pending = draft.lessons.map((_, i) => i);
    for (let round = 0; round <= 2; round += 1) {
      const controller = new AbortController();
      const signal = input.signal
        ? AbortSignal.any([input.signal, controller.signal])
        : controller.signal;
      // A failed request cancels its siblings; all are settled before saving/returning.
      for (
        let start = 0;
        start < pending.length;
        start += CHAPTER_CHECK_CONCURRENCY
      ) {
        signal.throwIfAborted();
        const checked = await Promise.allSettled(
          pending
            .slice(start, start + CHAPTER_CHECK_CONCURRENCY)
            .map(async (i) => {
              try {
                const item = lessonAt(i);
                const verdict = await check(item.lesson, i + 1, signal);
                item.attempts.push({
                  lesson: structuredClone(item.lesson),
                  verdict,
                });
                item.failedCheck = verdictReason(verdict);
              } catch (error) {
                controller.abort(error);
                throw error;
              }
            })
        );
        const failed = checked.find((item) => item.status === "rejected");
        if (failed?.status === "rejected") {
          throw failed.reason;
        }
      }
      pending = pending.filter((i) => lessonAt(i).failedCheck !== null);
      const requested = [...pending];
      if (!pending.length || round === 2) {
        break;
      }
      messages.push({
        content: dataBlock(run, "LESSON REPAIRS", {
          replacements: pending.map((i) => ({
            number: i + 1,
            previous: lessonAt(i).lesson,
            reason: lessonAt(i).failedCheck,
          })),
          triesRemaining: 2 - round,
        }),
        role: "user",
        timestamp: Date.now(),
      });
      const replacements = await request<{
        replacements: { number: number; lesson: Lesson }[];
      }>("finish_lessons", ReplacementsSchema, (value) => {
        const numbers = value.replacements.map(
          (replacement) => replacement.number - 1
        );
        if (
          new Set(numbers).size !== requested.length ||
          numbers.length !== requested.length ||
          numbers.some((i) => !requested.includes(i))
        ) {
          return [
            "Replace every requested lesson exactly once, using its lesson number; no other lessons.",
          ];
        }
        const changed = structuredClone(draft);
        for (const replacement of value.replacements) {
          changed.lessons[replacement.number - 1] = replacement.lesson;
        }
        return chapterProblems(changed, input.build, material);
      });
      for (const replacement of replacements.replacements) {
        draft.lessons[replacement.number - 1] = replacement.lesson;
        lessonAt(replacement.number - 1).lesson = replacement.lesson;
      }
    }
    return {
      builtAt: new Date().toISOString(),
      calls: input.build.calls
        .filter((c) => c.run === run || c.run.startsWith(`${run}/`))
        .map((c) => c.run),
      chapter: input.chapter,
      checker: input.build.models.checker.selection,
      elapsedMs: Date.now() - started,
      images: images.coverage,
      leftOut: draft.leftOut,
      lessons,
      model: input.build.models.chapters.selection,
      run,
      title: chapter.title,
      version: 1,
    };
  } catch (error) {
    failure = String(error);
    throw error;
  } finally {
    await save();
    await saveTranscript();
  }
}
