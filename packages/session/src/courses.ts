import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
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
import { verifiedProgressSeals } from "./course-outcome-evidence.ts";
import {
  type CourseProgressLesson,
  type CourseProgressMilestone,
  type CourseProgressResult,
  courseProgress,
} from "./course-progress.ts";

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
  readonly lessonNumbers: ReadonlyMap<string, string>;
  readonly milestones: readonly CourseProgressMilestone[];
  readonly publication: string;
  units?: ReadonlyMap<string, Unit>;
}

interface CatalogProgress {
  readonly claimsAvailable: boolean;
  readonly histories: ReadonlyMap<string, readonly CourseAttemptListing[]>;
  readonly progressAvailable: boolean;
  readonly status: CourseProgressResult;
}

const initialLesson = {
  action: "start",
  standing: null,
  state: "not-started",
} as const;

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
    const info = await lstat(path);
    if (!info.isFile() || (await realpath(path)) !== path) {
      throw new Error("A course manifest must be a canonical regular file.");
    }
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
function courseLessonNumbers(course: Course): ReadonlyMap<string, string> {
  const parts = new Map(course.parts.map(({ id }, index) => [id, index + 1]));
  const positions = new Map<string, number>();
  return new Map(
    course.lessons.map(({ id, part }) => {
      const position = (positions.get(part) ?? 0) + 1;
      positions.set(part, position);
      return [id, `${parts.get(part) ?? 0}.${position}`];
    })
  );
}

function courseMilestones(course: Course): readonly CourseProgressMilestone[] {
  const byMilestone = new Map<string, string[]>();
  for (const lesson of course.lessons) {
    const { milestone } = lesson.checked.lesson;
    const lessons = byMilestone.get(milestone.id) ?? [];
    lessons.push(lesson.id);
    byMilestone.set(milestone.id, lessons);
  }
  return course.level.milestones.map(({ id }) => ({
    id,
    lessons: byMilestone.get(id) ?? [],
  }));
}

function pageFor(
  entry: CachedCourse,
  units: ReadonlyMap<string, Unit>,
  progress: CatalogProgress
): Omit<CoursePageWire, "courseVersion"> {
  const { course, lessonNumbers } = entry;
  const { claimsAvailable, progressAvailable, status } = progress;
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
    claimsAvailable,
    goal: course.goal,
    id: course.course,
    lessons: course.lessons.map((lesson) => ({
      failedCheck: lesson.checked.failedCheck !== null,
      hasLab: lesson.checked.lesson.lab.type === "lab",
      id: lesson.id,
      milestone: lesson.checked.lesson.milestone.id,
      number: lessonNumbers.get(lesson.id) ?? "",
      part: lesson.part,
      ...(status.lessons.get(lesson.id) ?? initialLesson),
      title: lesson.checked.lesson.title.text,
    })),
    milestones: course.level.milestones.map((milestone, index) => {
      const current = status.milestones.get(milestone.id);
      if (!current) {
        throw new Error("Missing milestone projection.");
      }
      return {
        ...current,
        id: milestone.id,
        lessons: [...(entry.milestones[index]?.lessons ?? [])],
        name: milestone.name,
        sentences: milestone.sentences.map((sentence) => sentence.text),
      };
    }),
    needsLook: [...status.needsLook],
    parts: course.parts.map(({ id, name }) => ({ id, name })),
    progressAvailable,
    recommended:
      progressAvailable &&
      (claimsAvailable ||
        (status.recommended &&
          status.lessons.get(status.recommended)?.action === "carry-on"))
        ? status.recommended
        : null,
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

type LessonMaterial = Omit<
  CourseLessonWire,
  | "action"
  | "build"
  | "claimAvailable"
  | "courseVersion"
  | "progressAvailable"
  | "standing"
  | "state"
>;

function detailFor(
  entry: CachedCourse,
  lesson: Course["lessons"][number]
): LessonMaterial {
  const { course, lessonNumbers } = entry;
  const byId = new Map(course.lessons.map((item) => [item.id, item]));
  const link = (id: string) => {
    const target = byId.get(id);
    return target
      ? {
          lesson: id,
          number: lessonNumbers.get(target.id) ?? "",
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
    number: lessonNumbers.get(lesson.id) ?? "",
    outcomes: checked.outcomes,
    part: { id: lesson.part, name: part?.name ?? lesson.part },
    references: checked.references.map((reference) =>
      referenceLabel(reference)
    ),
    title: checked.title,
  };
}

function attemptHistories(attempts: readonly CourseAttemptListing[] | null) {
  if (!attempts) {
    return;
  }
  const histories = new Map<string, CourseAttemptListing[]>();
  for (const attempt of attempts) {
    const id = attempt.lesson.lesson;
    const history = histories.get(id) ?? [];
    history.push(attempt);
    histories.set(id, history);
  }
  for (const history of histories.values()) {
    history.sort((a, b) => a.ordinal - b.ordinal);
    if (
      !history.every(
        (attempt, index) =>
          followsCourseAttempt(attempt, history[index - 1]) &&
          (attempt.result || index === history.length - 1)
      )
    ) {
      return;
    }
  }
  return histories;
}

function validCourseGraph(course: Course): boolean {
  const parts = new Set(course.parts.map(({ id }) => id));
  const milestones = new Set(course.level.milestones.map(({ id }) => id));
  return (
    parts.size === course.parts.length &&
    milestones.size === course.level.milestones.length &&
    new Set(course.lessons.map(({ id }) => id)).size ===
      course.lessons.length &&
    course.lessons.every(
      (lesson) =>
        LESSON_ID.test(lesson.id) &&
        parts.has(lesson.part) &&
        milestones.has(lesson.checked.lesson.milestone.id)
    )
  );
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
  readonly #readProgress: RecordStore["readCourseProgress"];

  constructor(
    learningDirectory: string,
    readProgress: RecordStore["readCourseProgress"] = async () => ({
      attempts: [],
    })
  ) {
    this.#directory = resolve(learningDirectory);
    this.#readProgress = readProgress;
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
      const snapshot = await this.#readProgress(
        id,
        course.lessons.map((lesson) => lesson.id),
        "list"
      );
      const histories = attemptHistories(snapshot.attempts);
      courses.push({
        goal: course.goal,
        id,
        inProgress: course.lessons.filter((lesson) => {
          const attempt = histories?.get(lesson.id)?.at(-1);
          return attempt && !attempt.result;
        }).length,
        lessons: course.lessons.length,
      });
    }
    return { courses, unavailable };
  }

  async page(id: string) {
    if (!isCourseId(id)) {
      return;
    }
    const loaded = await this.#load(id);
    if (loaded.kind !== "course") {
      return;
    }
    const { entry } = loaded;
    const [units, progress] = await Promise.all([
      this.#units(id, entry),
      this.#progress(entry),
    ]);
    return {
      data: pageFor(entry, units, progress),
      publication: entry.publication,
    };
  }

  async lesson(
    courseId: string,
    lessonId: string
  ): Promise<Omit<CourseLessonWire, "courseVersion"> | undefined> {
    const target = await this.#loadLesson(courseId, lessonId);
    if (!target) {
      return;
    }
    const { entry, lesson } = target;
    const progress = await this.#progress(entry, lesson);
    const history = progress.histories.get(lesson.id) ?? [];
    const attempt = history.at(-1);
    const results = history
      .toReversed()
      .flatMap(({ result }) => (result ? [result] : []));
    const state = progress.status.lessons.get(lesson.id) ?? initialLesson;
    return {
      ...detailFor(entry, lesson),
      ...state,
      build: entry.publication,
      claimAvailable:
        progress.progressAvailable &&
        progress.claimsAvailable &&
        state.action === "start",
      progressAvailable: progress.progressAvailable,
      ...(results.length ? { results } : {}),
      ...(attempt && !attempt.result ? { revision: attempt.revision } : {}),
    };
  }

  async startPublication(
    course: string
  ): Promise<string | "missing" | "invalid"> {
    const loaded = isCourseId(course) ? await this.#load(course) : undefined;
    return loaded?.kind === "course"
      ? loaded.entry.publication
      : (loaded?.kind ?? "invalid");
  }

  /** Called only after removal preflight verified the admitted course tree and found build.json. */
  async assertBuildOwner(course: string): Promise<void> {
    if (!isCourseId(course)) {
      throw new CourseLessonBoundError("Invalid course owner.");
    }
    const raw: unknown = JSON.parse(
      await readFile(
        join(this.#directory, "courses", course, "build.json"),
        "utf8"
      )
    );
    if (!Value.Check(BuildSchema, raw) || raw.course !== course) {
      throw new CourseLessonBoundError(
        "The saved build does not match its course owner."
      );
    }
  }

  async publication(course: string): Promise<string | undefined> {
    const current = await this.startPublication(course);
    return current === "missing" || current === "invalid" ? undefined : current;
  }

  async #progress(
    entry: CachedCourse,
    only?: Course["lessons"][number]
  ): Promise<CatalogProgress> {
    const { course } = entry;
    const snapshot = await this.#readProgress(
      course.course,
      course.lessons.map(({ id }) => id),
      "page"
    );
    const histories = attemptHistories(snapshot.attempts);
    const claimsAvailable = snapshot.claims !== null;
    const claimed = new Set(
      snapshot.claims?.build === entry.publication
        ? snapshot.claims.lessons
        : []
    );
    const projected = await Promise.all(
      (only ? [only] : course.lessons).map(async (lesson) => {
        const { id } = lesson;
        const history = histories?.get(id) ?? [];
        const latest = history.at(-1);
        const sealed = await this.#sealedProgress(entry, lesson, history);
        return {
          claimed: claimed.has(id),
          id,
          open:
            latest && !latest.result
              ? { session: latest.session, updatedAt: latest.updatedAt }
              : undefined,
          outcomeCount: lesson.checked.lesson.outcomes.length,
          sealed,
        };
      })
    );
    const progressAvailable =
      histories !== undefined &&
      projected.every(({ sealed }) => sealed !== undefined);
    return {
      claimsAvailable,
      histories: histories ?? new Map(),
      progressAvailable,
      status: courseProgress({
        lessons: projected.map(({ open, sealed, ...lesson }) => ({
          ...lesson,
          ...(open && { open }),
          claimed: progressAvailable && lesson.claimed,
          sealed: progressAvailable ? (sealed ?? []) : [],
        })),
        milestones: only ? [] : entry.milestones,
      }),
    };
  }

  async #sealedProgress(
    entry: CachedCourse,
    lesson: Course["lessons"][number],
    history: readonly CourseAttemptListing[]
  ): Promise<CourseProgressLesson["sealed"] | undefined> {
    const latest = history.at(-1);
    if (
      !latest ||
      (latest.build !== undefined && latest.build !== entry.buildIdentity)
    ) {
      return [];
    }
    const chain = history.slice(latest.chainStart - 1);
    const [unstamped] = chain;
    const sealed = chain.filter(
      ({ result, build }) => result && build === entry.buildIdentity
    );
    if (
      unstamped?.result &&
      unstamped.build === undefined &&
      (await this.#matchesBuild(entry, lesson, unstamped.lesson, undefined))
    ) {
      sealed.unshift(unstamped);
    }
    // A stamp proves publication, not arbitrary outcome text or a changed
    // packet within a stamped retake chain. A bad row is not a missing answer.
    const packet = sealed[0]?.lesson;
    const outcomes = lesson.checked.lesson.outcomes.map(({ text }) => text);
    if (
      sealed.some(
        (attempt) =>
          !(
            isDeepStrictEqual(attempt.lesson.outcomes, outcomes) &&
            isDeepStrictEqual(attempt.lesson, packet)
          )
      )
    ) {
      return undefined;
    }
    return verifiedProgressSeals(sealed);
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
    const detail = detailFor(entry, lesson);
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
    let courseSignature: FileSignature | undefined;
    let buildSignature: FileSignature | undefined;
    try {
      courseSignature = await signature(join(folder, "course.json"));
      buildSignature = await signature(join(folder, "build.json"));
    } catch {
      this.#cache.delete(id);
      return { kind: "invalid" };
    }
    if (!courseSignature) {
      this.#cache.delete(id);
      return { kind: "missing" };
    }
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
      if (
        !Value.Check(CourseSchema, raw) ||
        raw.course !== id ||
        !validCourseGraph(raw)
      ) {
        this.#cache.delete(id);
        return { kind: "invalid" };
      }
      const publication = createHash("sha256")
        .update(JSON.stringify(raw))
        .digest("hex");
      const entry: CachedCourse = {
        buildIdentity: `${raw.at}:${publication}`,
        buildSignature,
        course: raw,
        courseSignature,
        lessonNumbers: courseLessonNumbers(raw),
        milestones: courseMilestones(raw),
        publication,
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
