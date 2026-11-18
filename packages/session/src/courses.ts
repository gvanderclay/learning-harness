import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  CourseLessonWire,
  CourseListWire,
  CoursePageWire,
} from "@learning-harness/contract";
import {
  type ArchiveRange,
  archiveWebPage,
  BuildSchema,
  type Course,
  CourseSchema,
  callPrice,
  type FoundDuringLesson,
  isCourseId,
  LessonMaterialError,
  leftOutUnitLabel,
  lessonMaterial,
  loadArchivePdf,
  readArchiveRange,
  referenceLabel,
  type Unit,
} from "@learning-harness/course-builder";
import {
  type CourseAttemptListing,
  followsCourseAttempt,
  type LessonPacket,
  PROBE_BOUNDS,
  type RecordStore,
  type RecordView,
} from "@learning-harness/record";
import { Value } from "typebox/value";

export class CourseLessonBoundError extends Error {}

const LESSON_ID = /^c[0-9]+-l[0-9]+$/u;

interface FileSignature {
  readonly ctimeMs: number;
  readonly ino: number;
  readonly mtimeMs: number;
  readonly size: number;
}

interface CachedCourse {
  readonly buildIdentity: string;
  readonly buildSignature: FileSignature | undefined;
  readonly course: Course;
  readonly courseSignature: FileSignature;
  units?: ReadonlyMap<string, Unit>;
}

type Loaded =
  | { readonly kind: "missing" }
  | { readonly kind: "invalid" }
  | { readonly kind: "course"; readonly entry: CachedCourse };

function same(
  left: FileSignature | undefined,
  right: FileSignature | undefined
): boolean {
  return (
    left?.mtimeMs === right?.mtimeMs &&
    left?.size === right?.size &&
    left?.ctimeMs === right?.ctimeMs &&
    left?.ino === right?.ino
  );
}

async function signature(path: string): Promise<FileSignature | undefined> {
  try {
    const info = await stat(path);
    const { ctimeMs, ino, mtimeMs, size } = info;
    return { ctimeMs, ino, mtimeMs, size };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** The builder's own number for a lesson: the part's 1-based position, then the
 * lesson's 1-based position among that part's lessons in path order. */
function lessonNumber(
  course: Course,
  lesson: Course["lessons"][number]
): string {
  const part = course.parts.findIndex((item) => item.id === lesson.part) + 1;
  const position =
    course.lessons
      .filter((item) => item.part === lesson.part)
      .findIndex((item) => item.id === lesson.id) + 1;
  return `${part}.${position}`;
}

function pageFor(
  course: Course,
  units: ReadonlyMap<string, Unit>
): CoursePageWire {
  const leftOut = new Map<string, string[]>();
  for (const item of course.leftOut) {
    leftOut.set(item.reason, [
      ...(leftOut.get(item.reason) ?? []),
      leftOutUnitLabel(units.get(item.unit), item.unit),
    ]);
  }
  const dollars = course.calls.reduce(
    (sum, call) => sum + (callPrice(call) ?? 0),
    0
  );
  return {
    builtAt: course.at,
    goal: course.goal,
    id: course.course,
    lessons: course.lessons.map((lesson) => ({
      failedCheck: lesson.checked.failedCheck !== null,
      hasLab: lesson.checked.lesson.lab.type === "lab",
      id: lesson.id,
      milestone: lesson.checked.lesson.milestone.id,
      number: lessonNumber(course, lesson),
      part: lesson.part,
      state: "not-started",
      title: lesson.checked.lesson.title.text,
    })),
    milestones: course.level.milestones.map((milestone) => ({
      id: milestone.id,
      lessons: course.lessons
        .filter((lesson) => lesson.checked.lesson.milestone.id === milestone.id)
        .map((lesson) => lesson.id),
      name: milestone.name,
      sentences: milestone.sentences.map((sentence) => sentence.text),
    })),
    parts: course.parts.map(({ id, name }) => ({ id, name })),
    recommended: course.lessons[0]?.id ?? null,
    report: {
      checks: course.failures.map(({ check, lesson, reason }) => ({
        check,
        lesson,
        reason,
      })),
      dollars,
      dollarsPartial: course.calls.some((call) => callPrice(call) === null),
      failed: course.lessons.flatMap((lesson) =>
        lesson.checked.failedCheck === null
          ? []
          : [{ lesson: lesson.id, reason: lesson.checked.failedCheck }]
      ),
      gaps: course.joined.result.gaps,
      leftOut: [...leftOut].map(([reason, labels]) => ({
        reason,
        units: labels,
      })),
      moved: course.joined.result.moves.map(({ after, lesson, reason }) => ({
        after,
        lesson,
        reason,
      })),
      notBuilt: course.notBuilt.map(({ chapter, reason, title }) => ({
        chapter,
        reason,
        title,
      })),
      sources: course.sources.length,
    },
  };
}

function detailFor(
  course: Course,
  lesson: Course["lessons"][number]
): CourseLessonWire {
  const byId = new Map(course.lessons.map((item) => [item.id, item]));
  const link = (id: string) => {
    const target = byId.get(id);
    return target
      ? {
          lesson: id,
          number: lessonNumber(course, target),
          title: target.checked.lesson.title.text,
        }
      : undefined;
  };
  const milestone = course.level.milestones.find(
    (item) => item.id === lesson.checked.lesson.milestone.id
  );
  const part = course.parts.find((item) => item.id === lesson.part);
  const move = course.joined.result.moves.find(
    (item) => item.lesson === lesson.id
  );
  const checked = lesson.checked.lesson;
  const good = checked.goodPerformance;
  return {
    buildsOn: lesson.buildsOn.flatMap((id) => {
      const value = link(id);
      return value ? [value] : [];
    }),
    failedCheck: lesson.checked.failedCheck,
    goal: checked.goal,
    goodPerformance: good
      ? {
          sentence: milestone?.sentences[good.sentence - 1]?.text ?? "",
          text: good.text,
        }
      : null,
    id: lesson.id,
    lab:
      checked.lab.type === "lab"
        ? {
            build: checked.lab.build,
            continues: lesson.continues
              ? (link(lesson.continues) ?? null)
              : null,
            from: checked.lab.from,
            measure: checked.lab.measure,
            origin: checked.lab.origin,
            shows: checked.lab.outcomes,
            type: "lab",
          }
        : { reason: checked.lab.reason, type: "none" },
    milestone: {
      id: checked.milestone.id,
      name: milestone?.name ?? checked.milestone.id,
      origin: checked.milestone.origin,
    },
    moved: move ? { after: move.after, reason: move.reason } : null,
    number: lessonNumber(course, lesson),
    outcomes: checked.outcomes,
    part: { id: lesson.part, name: part?.name ?? lesson.part },
    references: checked.references.map((reference) =>
      referenceLabel(reference)
    ),
    state: "not-started",
    title: checked.title,
  };
}

function newestAttempt(
  attempts: readonly CourseAttemptListing[],
  lesson: string
): CourseAttemptListing | undefined {
  const ordered = attempts
    .filter((attempt) => attempt.lesson.lesson === lesson)
    .toSorted((a, b) => a.ordinal - b.ordinal);
  return ordered.every(
    (attempt, index) =>
      followsCourseAttempt(attempt, ordered[index - 1]) &&
      (attempt.result || index === ordered.length - 1)
  )
    ? ordered.at(-1)
    : undefined;
}

/** Stamps identify a publication without reading its archive. Unstamped
 * attempts require an exact packet; when creating a retake, also verify the
 * reconstructed packet for a stamped predecessor. */
function matchesPublication(
  publishedBuild: string,
  build: string | undefined,
  packet: LessonPacket,
  publishedPacket?: LessonPacket
): boolean {
  if (build !== undefined && build !== publishedBuild) {
    return false;
  }
  return publishedPacket
    ? isDeepStrictEqual(packet, publishedPacket)
    : build !== undefined;
}

/** Reads the built courses in one learning folder. A course is
 * `courses/<id>/course.json`, validated with the builder's CourseSchema; its
 * sibling build.json supplies the builder's left-out unit labels and nothing
 * else. Both files are cached by size and modification time, so a repeated
 * request does not read the 5.8 MB course file again. */
export class CourseCatalog {
  readonly #cache = new Map<string, CachedCourse>();
  readonly #directory: string;
  readonly #attempts: RecordStore["courseAttempts"];

  constructor(
    learningDirectory: string,
    attempts: RecordStore["courseAttempts"] = async () => []
  ) {
    this.#directory = resolve(learningDirectory);
    this.#attempts = attempts;
  }

  async list(): Promise<CourseListWire> {
    const directory = this.#directory;
    let names: string[];
    try {
      names = await readdir(join(directory, "courses"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { courses: [], unavailable: 0 };
      }
      throw error;
    }
    const courses: CourseListWire["courses"] = [];
    let unavailable = 0;
    for (const id of names.sort()) {
      if (!isCourseId(id)) {
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: Each course folder is validated in id order.
      const loaded = await this.#load(id);
      if (loaded.kind === "missing") {
        continue;
      }
      if (loaded.kind === "invalid") {
        unavailable += 1;
        continue;
      }
      const { course } = loaded.entry;
      const attempts = await this.#attempts(id);
      courses.push({
        goal: course.goal,
        id,
        inProgress: course.lessons.filter((lesson) => {
          const attempt = newestAttempt(attempts, lesson.id);
          return attempt && !attempt.result;
        }).length,
        lessons: course.lessons.length,
      });
    }
    return { courses, unavailable };
  }

  async page(id: string): Promise<CoursePageWire | undefined> {
    if (!isCourseId(id)) {
      return undefined;
    }
    const loaded = await this.#load(id);
    if (loaded.kind !== "course") {
      return undefined;
    }
    const page = pageFor(
      loaded.entry.course,
      await this.#units(id, loaded.entry)
    );
    const { course } = loaded.entry;
    const attempts = await this.#attempts(id);
    const current = await Promise.all(
      course.lessons.map((lesson) =>
        this.#currentAttempt(loaded.entry, lesson, attempts)
      )
    );
    const lessons = page.lessons.map(
      (lesson, index): CoursePageWire["lessons"][number] => {
        const attempt = current[index];
        return attempt
          ? {
              ...lesson,
              session: attempt.session,
              state: attempt.result?.state ?? "in-progress",
            }
          : lesson;
      }
    );
    const active = current
      .filter(
        (attempt): attempt is CourseAttemptListing =>
          attempt !== undefined && !attempt.result
      )
      .sort(
        (a, b) =>
          b.updatedAt - a.updatedAt ||
          a.lesson.lesson.localeCompare(b.lesson.lesson)
      );
    return {
      ...page,
      lessons,
      recommended:
        active[0]?.lesson.lesson ??
        lessons.find(({ state }) => state === "not-started")?.id ??
        null,
    };
  }

  async lesson(
    courseId: string,
    lessonId: string
  ): Promise<CourseLessonWire | undefined> {
    if (!(isCourseId(courseId) && LESSON_ID.test(lessonId))) {
      return undefined;
    }
    const loaded = await this.#load(courseId);
    if (loaded.kind !== "course") {
      return undefined;
    }
    const lesson = loaded.entry.course.lessons.find(
      (item) => item.id === lessonId
    );
    if (!lesson) {
      return;
    }
    const { course } = loaded.entry;
    const detail = detailFor(course, lesson);
    const attempts = await this.#attempts(courseId);
    const attempt = await this.#currentAttempt(loaded.entry, lesson, attempts);
    const results = attempts
      .filter((item) => item.lesson.lesson === lessonId)
      .toSorted((a, b) => b.ordinal - a.ordinal)
      .flatMap((item) => (item.result ? [item.result] : []));
    return {
      ...detail,
      ...(results.length ? { results } : {}),
      ...(attempt
        ? {
            session: attempt.session,
            state: attempt.result?.state ?? "in-progress",
          }
        : {}),
      ...(attempt && !attempt.result ? { revision: attempt.revision } : {}),
    };
  }

  async #currentAttempt(
    entry: CachedCourse,
    lesson: Course["lessons"][number],
    attempts: readonly CourseAttemptListing[]
  ): Promise<CourseAttemptListing | undefined> {
    const latest = newestAttempt(attempts, lesson.id);
    // An open attempt always owns Carry On, even after a manifest rewrite.
    return latest &&
      (!latest.result ||
        (await this.#matchesBuild(entry, lesson, latest.lesson, latest.build)))
      ? latest
      : undefined;
  }

  async #matchesBuild(
    entry: CachedCourse,
    lesson: Course["lessons"][number],
    packet: LessonPacket,
    build: string | undefined
  ): Promise<boolean> {
    if (build !== undefined) {
      return matchesPublication(entry.buildIdentity, build, packet);
    }
    try {
      const current = await this.#makePacket(entry, lesson);
      return matchesPublication(current.build, build, packet, current.packet);
    } catch (error) {
      if (
        error instanceof LessonMaterialError ||
        error instanceof CourseLessonBoundError
      ) {
        // An outline alone cannot establish compatibility. Leave dated history
        // readable; Start still reports any actual failure to load the material.
        return false;
      }
      throw error;
    }
  }

  async matchesBuild(view: RecordView): Promise<boolean> {
    const packet = view.lesson;
    if (!packet) {
      return false;
    }
    const loaded = await this.#load(packet.course);
    // A missing manifest cannot reattribute a saved attempt to another build.
    if (loaded.kind !== "course") {
      return true;
    }
    const { course } = loaded.entry;
    const lesson = course.lessons.find((item) => item.id === packet.lesson);
    if (!lesson) {
      return false;
    }
    return this.#matchesBuild(
      loaded.entry,
      lesson,
      packet,
      view.courseAttempt?.build
    );
  }

  archivePage(
    url: string,
    page: import("@learning-harness/web").WebPage,
    found: FoundDuringLesson
  ) {
    return archiveWebPage(this.#directory, url, page, found);
  }

  async archiveList(courseId: string) {
    const loaded = await this.#load(courseId);
    if (loaded.kind !== "course") {
      throw new Error("Course archive is unavailable.");
    }
    return Promise.all(
      loaded.entry.course.sources.flatMap((source) =>
        source.files
          .filter((file) => file.kind !== "binary")
          .map(async (file) => ({
            kind: file.kind,
            ...(file.kind === "pdf"
              ? {
                  pages: (
                    await loadArchivePdf(this.#directory, source.id, file)
                  ).pageCount,
                }
              : { lines: file.lines }),
            path: file.path,
            source: source.id,
          }))
      )
    );
  }

  async archiveRead(courseId: string, name: string, range: ArchiveRange) {
    const loaded = await this.#load(courseId);
    if (loaded.kind !== "course") {
      throw new Error("Course archive is unavailable.");
    }
    return readArchiveRange(
      this.#directory,
      loaded.entry.course.sources,
      name,
      range
    );
  }

  async retakePacket(courseId: string, lessonId: string, prior: RecordView) {
    const target = await this.#loadLesson(courseId, lessonId);
    if (!(target && prior.lesson)) {
      return;
    }
    const { entry, lesson } = target;
    const material = await this.#makePacket(entry, lesson);
    return matchesPublication(
      material.build,
      prior.courseAttempt?.build,
      prior.lesson,
      material.packet
    )
      ? material
      : undefined;
  }

  async startPacket(courseId: string, lessonId: string, sealed?: RecordView) {
    const target = await this.#loadLesson(courseId, lessonId);
    if (!target) {
      return;
    }
    const { entry, lesson } = target;
    const build = sealed?.courseAttempt?.build;
    const packet = sealed?.lesson;
    if (packet && matchesPublication(entry.buildIdentity, build, packet)) {
      return "finished" as const;
    }
    const material = await this.#makePacket(entry, lesson);
    return packet &&
      matchesPublication(material.build, build, packet, material.packet)
      ? ("finished" as const)
      : material;
  }

  async #loadLesson(courseId: string, lessonId: string) {
    if (!(isCourseId(courseId) && LESSON_ID.test(lessonId))) {
      return;
    }
    const loaded = await this.#load(courseId);
    if (loaded.kind !== "course") {
      return;
    }
    const { course } = loaded.entry;
    const lesson = course.lessons.find((item) => item.id === lessonId);
    return lesson ? { entry: loaded.entry, lesson } : undefined;
  }

  async #makePacket(
    entry: CachedCourse,
    lesson: Course["lessons"][number]
  ): Promise<{ build: string; packet: LessonPacket }> {
    const { course } = entry;
    const detail = detailFor(course, lesson);
    const outcomes = detail.outcomes.map((item) => item.text);
    let bound: string | undefined;
    if (outcomes.length > PROBE_BOUNDS.criteria) {
      bound = `at most ${PROBE_BOUNDS.criteria} outcomes`;
    } else if (
      outcomes.some(
        (outcome) => [...outcome].length > PROBE_BOUNDS.criterionChars
      )
    ) {
      bound = `at most ${PROBE_BOUNDS.criterionChars} characters per outcome`;
    } else if ([...detail.goal.text].length > PROBE_BOUNDS.goalChars) {
      bound = `at most ${PROBE_BOUNDS.goalChars} goal characters`;
    }
    if (bound) {
      throw new CourseLessonBoundError(
        `Lesson ${lesson.id} (${detail.title.text}) exceeds the diagnostic brief bound: ${bound}.`
      );
    }
    const material = await lessonMaterial(
      this.#directory,
      course,
      lesson.checked.lesson.references
    );
    const milestone = course.level.milestones.find(
      (item) => item.id === detail.milestone.id
    );
    return {
      build: entry.buildIdentity,
      packet: {
        buildsOn: detail.buildsOn.map((item) => item.title),
        course: course.course,
        goal: detail.goal.text,
        goodPerformance: detail.goodPerformance,
        lab: JSON.stringify(detail.lab),
        lesson: lesson.id,
        material: material.map((item) => ({
          ...item,
          hash: createHash("sha256").update(item.text).digest("hex"),
        })),
        milestone: {
          name: detail.milestone.name,
          sentences: milestone?.sentences.map((item) => item.text) ?? [],
        },
        number: detail.number,
        otherLessons: course.lessons
          .filter((item) => item.id !== lesson.id)
          .map((item) => ({
            goal: item.checked.lesson.goal.text,
            title: item.checked.lesson.title.text,
          })),
        outcomes,
        title: detail.title.text,
      },
    };
  }

  async #load(id: string): Promise<Loaded> {
    const directory = this.#directory;
    const folder = join(directory, "courses", id);
    const courseSignature = await signature(join(folder, "course.json"));
    if (!courseSignature) {
      this.#cache.delete(id);
      return { kind: "missing" };
    }
    const buildSignature = await signature(join(folder, "build.json"));
    const cached = this.#cache.get(id);
    if (
      cached &&
      same(cached.courseSignature, courseSignature) &&
      same(cached.buildSignature, buildSignature)
    ) {
      return { entry: cached, kind: "course" };
    }
    try {
      const raw: unknown = JSON.parse(
        await readFile(join(folder, "course.json"), "utf8")
      );
      if (!Value.Check(CourseSchema, raw) || raw.course !== id) {
        this.#cache.delete(id);
        return { kind: "invalid" };
      }
      const entry: CachedCourse = {
        buildIdentity: `${raw.at}:${createHash("sha256").update(JSON.stringify(raw)).digest("hex")}`,
        buildSignature,
        course: raw,
        courseSignature,
      };
      this.#cache.set(id, entry);
      return { entry, kind: "course" };
    } catch {
      // A folder whose course.json cannot be read or parsed is counted unavailable.
      this.#cache.delete(id);
      return { kind: "invalid" };
    }
  }

  async #units(
    id: string,
    entry: CachedCourse
  ): Promise<ReadonlyMap<string, Unit>> {
    if (entry.units) {
      return entry.units;
    }
    const units = new Map<string, Unit>();
    if (entry.buildSignature) {
      try {
        const raw: unknown = JSON.parse(
          await readFile(
            join(this.#directory, "courses", id, "build.json"),
            "utf8"
          )
        );
        if (Value.Check(BuildSchema, raw)) {
          for (const unit of raw.units) {
            units.set(unit.id, unit);
          }
        }
      } catch {
        // A missing or invalid build index only loses the builder's unit labels.
      }
    }
    entry.units = units;
    return units;
  }
}
