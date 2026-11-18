/**
 * Pure course-page progress reduction.
 *
 * The caller owns compatibility and ordering: `sealed` contains only attempts
 * that match the current published build or exact saved packet chain, in storage
 * ordinal order, and `open` is the lesson's open attempt even after a rebuild.
 * This module never reads a build string, packet hash or score, so it cannot
 * invent cross-build transfer or compare rounded scores.
 *
 * A seal's `null` outcome means that attempt has no fresh counted answer for
 * that outcome; it never overwrites earlier evidence. An actual complete dated
 * seal with at least one fresh status and every current outcome shown establishes
 * Done for the first time. An empty complete seal cannot create Done or restore
 * it after a regression. Once Done is established, fresh per-outcome statuses are
 * authoritative: all current outcomes shown is Done, and any other current state
 * is Needs review. Unresolved is not shown and is never treated as wrong.
 */

export type CourseProgressOutcomeStatus = "shown" | "not-shown" | "unresolved";

export type CourseProgressStanding =
  | "done"
  | "finished-with-gaps"
  | "needs-review";

export type CourseProgressState =
  | "not-started"
  | "in-progress"
  | CourseProgressStanding
  | "claimed";

export type CourseProgressAction = "start" | "carry-on" | "take-again";

export interface CourseProgressSeal {
  readonly outcomes: readonly (CourseProgressOutcomeStatus | null)[];
  readonly session: string;
  readonly state: "done" | "finished-with-gaps";
}

export interface CourseProgressOpenAttempt {
  readonly session: string;
  readonly updatedAt: number;
}

export interface CourseProgressLesson {
  readonly claimed: boolean;
  readonly id: string;
  readonly open?: CourseProgressOpenAttempt;
  readonly outcomeCount: number;
  readonly sealed: readonly CourseProgressSeal[];
}

export interface CourseProgressMilestone {
  readonly id: string;
  readonly lessons: readonly string[];
}

export interface CourseProgressInput {
  readonly lessons: readonly CourseProgressLesson[];
  readonly milestones: readonly CourseProgressMilestone[];
}

export interface CourseProgressLessonResult {
  readonly action: CourseProgressAction;
  readonly session?: string;
  readonly standing: CourseProgressStanding | null;
  readonly state: CourseProgressState;
}

export interface CourseProgressMilestoneResult {
  readonly counts: {
    readonly total: number;
    readonly done: number;
    readonly finishedWithGaps: number;
    readonly needsReview: number;
    readonly claimed: number;
    readonly inProgress: number;
  };
  readonly reached: boolean;
}

export interface CourseProgressResult {
  readonly lessons: ReadonlyMap<string, CourseProgressLessonResult>;
  readonly milestones: ReadonlyMap<string, CourseProgressMilestoneResult>;
  readonly needsLook: readonly string[];
  readonly recommended: string | null;
}

const STANDING = {
  done: "done",
  finishedWithGaps: "finished-with-gaps",
  needsReview: "needs-review",
} as const satisfies Record<string, CourseProgressStanding>;

function isStatus(value: unknown): value is CourseProgressOutcomeStatus {
  return value === "shown" || value === "not-shown" || value === "unresolved";
}

function outcomeCountFor(lesson: CourseProgressLesson): number {
  return Number.isSafeInteger(lesson.outcomeCount) && lesson.outcomeCount > 0
    ? lesson.outcomeCount
    : 0;
}

function uniqueIds(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

/** Applies only fresh non-null statuses; returns whether the seal had any. */
function applySeal(
  seal: CourseProgressSeal,
  current: (CourseProgressOutcomeStatus | null)[]
): boolean {
  let fresh = false;
  for (let index = 0; index < current.length; index += 1) {
    const status = seal.outcomes[index];
    if (isStatus(status)) {
      current[index] = status;
      fresh = true;
    }
  }
  return fresh;
}

function allShown(
  current: readonly (CourseProgressOutcomeStatus | null)[]
): boolean {
  return current.length > 0 && current.every((status) => status === "shown");
}

function sealState(lesson: CourseProgressLesson): {
  readonly allShown: boolean;
  readonly anySeal: boolean;
  readonly established: boolean;
} {
  const current: (CourseProgressOutcomeStatus | null)[] = Array.from(
    { length: outcomeCountFor(lesson) },
    () => null
  );
  let anySeal = false;
  let established = false;
  for (const seal of lesson.sealed) {
    anySeal = true;
    const fresh = applySeal(seal, current);
    if (!established && seal.state === "done" && fresh && allShown(current)) {
      established = true;
    }
  }
  return { allShown: allShown(current), anySeal, established };
}

function standingFor(
  lesson: CourseProgressLesson
): CourseProgressStanding | null {
  const { allShown: shown, anySeal, established } = sealState(lesson);
  if (established) {
    return shown ? STANDING.done : STANDING.needsReview;
  }
  return anySeal ? STANDING.finishedWithGaps : null;
}

function stateFor(
  lesson: CourseProgressLesson,
  standing: CourseProgressStanding | null
): CourseProgressState {
  if (lesson.open) {
    return "in-progress";
  }
  if (standing !== null) {
    return standing;
  }
  return lesson.claimed ? "claimed" : "not-started";
}

function actionFor(
  lesson: CourseProgressLesson,
  standing: CourseProgressStanding | null
): CourseProgressAction {
  if (lesson.open) {
    return "carry-on";
  }
  return standing === null ? "start" : "take-again";
}

function reduceLesson(
  lesson: CourseProgressLesson
): CourseProgressLessonResult {
  const standing = standingFor(lesson);
  const session = lesson.open?.session ?? lesson.sealed.at(-1)?.session;
  return {
    action: actionFor(lesson, standing),
    ...(session === undefined ? {} : { session }),
    standing,
    state: stateFor(lesson, standing),
  };
}

function lessonsById(
  lessons: readonly CourseProgressLesson[]
): Map<string, CourseProgressLesson> {
  const byId = new Map<string, CourseProgressLesson>();
  for (const lesson of lessons) {
    if (!byId.has(lesson.id)) {
      byId.set(lesson.id, lesson);
    }
  }
  return byId;
}

function reducedLessons(
  byId: ReadonlyMap<string, CourseProgressLesson>
): Map<string, CourseProgressLessonResult> {
  const lessons = new Map<string, CourseProgressLessonResult>();
  for (const lesson of byId.values()) {
    lessons.set(lesson.id, reduceLesson(lesson));
  }
  return lessons;
}

/** Milestone path order, then any lesson the caller did not place in a milestone. */
function pathOrder(input: CourseProgressInput): string[] {
  const ordered = uniqueIds(
    input.milestones.flatMap((milestone) => milestone.lessons)
  );
  const seen = new Set(ordered);
  for (const lesson of input.lessons) {
    if (!seen.has(lesson.id)) {
      seen.add(lesson.id);
      ordered.push(lesson.id);
    }
  }
  return ordered;
}

function needsLookFor(
  input: CourseProgressInput,
  lessons: ReadonlyMap<string, CourseProgressLessonResult>
): string[] {
  return pathOrder(input).filter((id) => {
    const standing = lessons.get(id)?.standing;
    return (
      standing === STANDING.finishedWithGaps ||
      standing === STANDING.needsReview
    );
  });
}

function recommendedFor(
  input: CourseProgressInput,
  byId: ReadonlyMap<string, CourseProgressLesson>,
  lessons: ReadonlyMap<string, CourseProgressLessonResult>
): string | null {
  let active:
    | {
        readonly lesson: CourseProgressLesson;
        readonly open: CourseProgressOpenAttempt;
      }
    | undefined;
  for (const lesson of byId.values()) {
    const { open } = lesson;
    if (!open) {
      continue;
    }
    if (
      active === undefined ||
      open.updatedAt > active.open.updatedAt ||
      (open.updatedAt === active.open.updatedAt && lesson.id < active.lesson.id)
    ) {
      active = { lesson, open };
    }
  }
  if (active) {
    return active.lesson.id;
  }
  for (const id of pathOrder(input)) {
    if (lessons.get(id)?.state === "not-started") {
      return id;
    }
  }
  return null;
}

function countsFor(
  ids: readonly string[],
  byId: ReadonlyMap<string, CourseProgressLesson>,
  lessons: ReadonlyMap<string, CourseProgressLessonResult>
): CourseProgressMilestoneResult["counts"] {
  let done = 0;
  let finishedWithGaps = 0;
  let needsReview = 0;
  let claimed = 0;
  let inProgress = 0;
  for (const id of ids) {
    const lesson = byId.get(id);
    const result = lessons.get(id);
    if (!(lesson && result)) {
      continue;
    }
    if (result.standing === STANDING.done) {
      done += 1;
    } else if (result.standing === STANDING.finishedWithGaps) {
      finishedWithGaps += 1;
    } else if (result.standing === STANDING.needsReview) {
      needsReview += 1;
    }
    if (result.state === "claimed") {
      claimed += 1;
    }
    if (lesson.open) {
      inProgress += 1;
    }
  }
  return {
    claimed,
    done,
    finishedWithGaps,
    inProgress,
    needsReview,
    total: ids.length,
  };
}

function milestonesFor(
  input: CourseProgressInput,
  byId: ReadonlyMap<string, CourseProgressLesson>,
  lessons: ReadonlyMap<string, CourseProgressLessonResult>
): Map<string, CourseProgressMilestoneResult> {
  const milestones = new Map<string, CourseProgressMilestoneResult>();
  for (const milestone of input.milestones) {
    const ids = uniqueIds(milestone.lessons);
    milestones.set(milestone.id, {
      counts: countsFor(ids, byId, lessons),
      reached:
        ids.length > 0 &&
        ids.every((id) => lessons.get(id)?.standing === STANDING.done),
    });
  }
  return milestones;
}

export function courseProgress(
  input: CourseProgressInput
): CourseProgressResult {
  const byId = lessonsById(input.lessons);
  const lessons = reducedLessons(byId);
  return {
    lessons,
    milestones: milestonesFor(input, byId, lessons),
    needsLook: needsLookFor(input, lessons),
    recommended: recommendedFor(input, byId, lessons),
  };
}
