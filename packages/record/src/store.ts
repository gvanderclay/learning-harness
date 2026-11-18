import { randomUUID } from "node:crypto";
import { closeSync, constants, openSync } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  applyReview,
  decodeProgress,
  emptyProgress,
  type ProgressFile,
  type ReviewCommand,
  ReviewError,
  type ReviewOutcome,
  reviewInbox,
  type SourceQuestion,
  withoutSessions,
} from "@learning-harness/review";
import {
  attemptCreateId,
  courseAttempt,
  followsCourseAttempt,
} from "./course-attempt.ts";
import { checkedCourseClaims, decodeCourseClaims } from "./course-claims.ts";
import { courseAnswerEvidence } from "./course-evidence.ts";
import { decodeFile, decodeForRecovery, type SessionFile } from "./file.ts";
import { isSessionId, learningSessionIdFor } from "./ids.ts";
import {
  type CommandId,
  type CommitResult,
  type CourseAttemptListing,
  type DurableInput,
  RecordAccessError,
  type RecordChange,
  RecordFileError,
  type RecordHandle,
  RecordSaveError,
  type RecordStore,
  type RecordView,
  type RepairReport,
  type SavedLearningSessionSummary,
  type SessionId,
  type StoredLab,
  type StoredLearningSessions,
} from "./index.ts";
import { courseLesson } from "./lesson.ts";
import { practiceExchanges } from "./practice.ts";
import { recordRecovery } from "./recovery.ts";
import {
  internalTurnCollision,
  labUseRefusal,
  receiptFor,
  reduce,
} from "./reduce.ts";
import { noRepair, repair } from "./repair.ts";
import { learningTitle } from "./title.ts";
import { learningPhase, toView } from "./transcript.ts";

/** macOS open(2) flags Node does not export: take a flock with the open, fail instead of waiting. */
const O_EXLOCK = 0x20;
const O_NONBLOCK = 0x4;

const courseNamePattern = /^[a-z0-9][a-z0-9-]*-[a-f0-9]{8}$/u;
const courseLessonPattern = /^c[0-9]+-l[0-9]+$/u;
const labNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const pidPattern = /^\d+$/u;

const noop = (): undefined => undefined;

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}

function unavailableRecord(error: unknown): boolean {
  return (
    error instanceof RecordAccessError ||
    error instanceof RecordFileError ||
    (error instanceof Error &&
      "code" in error &&
      ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "EIO", "ELOOP"].includes(
        String(error.code)
      ))
  );
}

function contains(directory: string, path: string): boolean {
  const fromDirectory = relative(directory, path);
  return !(
    fromDirectory === ".." ||
    fromDirectory.startsWith(`..${sep}`) ||
    isAbsolute(fromDirectory)
  );
}

function encodeReadable(file: SessionFile): {
  readonly saved: SessionFile;
  readonly text: string;
} {
  const text = `${JSON.stringify(file, null, 2)}\n`;
  try {
    return { saved: decodeFile(JSON.parse(text)), text };
  } catch (error) {
    throw new Error(
      "The change would save a session record that cannot be read back, so it was refused.",
      { cause: error }
    );
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) {
      deepFreeze(item);
    }
  }
  return value;
}

function withView(result: CommitResult, view: RecordView): CommitResult {
  return "view" in result ? { ...result, view } : result;
}

async function atomicReplace(
  path: string,
  text: string,
  mode = 0o600
): Promise<void> {
  try {
    const temp = `${path}.${process.pid}.tmp`;
    const flags =
      // biome-ignore lint/suspicious/noBitwiseOperators: open(2) flags are a bit set; never follow a record temp-file symlink.
      constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_TRUNC |
      constants.O_NOFOLLOW;
    const file = await open(temp, flags, mode);
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } catch (error) {
    throw new RecordSaveError({ outcome: "unchanged", path }, { cause: error });
  }
  try {
    await syncDirectory(dirname(path));
  } catch (error) {
    throw new RecordSaveError({ outcome: "unknown", path }, { cause: error });
  }
}

async function save(path: string, file: SessionFile): Promise<SessionFile> {
  const { saved, text } = encodeReadable(file);
  await atomicReplace(path, text);
  return saved;
}

async function syncDirectory(path: string): Promise<void> {
  const directory = await open(path, "r");
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function removeStaleTemps(path: string): Promise<void> {
  const prefix = `${basename(path)}.`;
  const stale = (await readdir(dirname(path))).filter(
    (name) =>
      name.startsWith(prefix) &&
      name.endsWith(".tmp") &&
      pidPattern.test(name.slice(prefix.length, -".tmp".length))
  );
  await Promise.all(stale.map((name) => rm(join(dirname(path), name))));
}

async function readRecord(
  path: string,
  allowMissingFinalCards: boolean
): Promise<SessionFile | undefined> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return;
    }
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new RecordFileError(`Session record ${path} is not JSON.`, {
      cause: error,
    });
  }
  return allowMissingFinalCards ? decodeForRecovery(value) : decodeFile(value);
}

class Handle implements RecordHandle {
  /** Canonical owner captured when this session is located, not a store-wide path. */
  readonly path: string;
  readonly #validatePath: (file: SessionFile, exact: boolean) => Promise<void>;
  readonly #readLab: (lab: string) => Promise<{ id: string; spec: string }>;
  #file: SessionFile;
  #view: RecordView;
  #refusal: unknown;
  #lane: Promise<unknown> = Promise.resolve();

  constructor(
    path: string,
    file: SessionFile,
    validatePath: (file: SessionFile, exact: boolean) => Promise<void>,
    readLab: (lab: string) => Promise<{ id: string; spec: string }>
  ) {
    this.path = path;
    this.#validatePath = validatePath;
    this.#readLab = readLab;
    this.#file = deepFreeze(file);
    this.#view = deepFreeze(toView(this.#file));
  }

  sameCreation(
    createId: string,
    mechanics: SessionFile["mechanics"],
    practiceFrom?: SessionId,
    lesson?: import("./lesson.ts").LessonPacket
  ): boolean {
    return (
      this.#file.createId === createId &&
      this.#file.mechanics === mechanics &&
      this.#file.practice?.source === practiceFrom &&
      courseLesson(this.#file.entries)?.course === lesson?.course &&
      courseLesson(this.#file.entries)?.lesson === lesson?.lesson
    );
  }

  get usable(): boolean {
    return this.#refusal === undefined;
  }

  view(): RecordView {
    return this.#view;
  }

  receipt(
    id: CommandId,
    input: DurableInput
  ): ReturnType<RecordHandle["receipt"]> {
    return receiptFor(this.#file, id, input);
  }

  commit(change: RecordChange): Promise<CommitResult> {
    const own = structuredClone(change);
    const run = this.#lane.then(() => this.#apply(own));
    this.#lane = run.then(noop, noop);
    return run;
  }

  async close(): Promise<void> {
    await this.#lane;
    this.#refusal ??= new Error("The session store is closed.");
  }

  async #apply(change: RecordChange): Promise<CommitResult> {
    if (this.#refusal !== undefined) {
      throw this.#refusal;
    }
    let labContext: { id: string; spec: string } | undefined;
    if (
      change.kind === "input" &&
      change.input.kind === "use-lab" &&
      receiptFor(this.#file, change.command, change.input) === null &&
      !internalTurnCollision(this.#file, change.command) &&
      !labUseRefusal(this.#file, change.input.lab) &&
      !this.#file.association
    ) {
      // Direct loader: using Store.#serial here would deadlock close(), which awaits this handle.
      labContext = await this.#readLab(change.input.lab);
    }
    const { next, result } = reduce(this.#file, change, labContext);
    if (next === this.#file) {
      return withView(result, this.#view);
    }
    const { saved, text } = encodeReadable(next);
    try {
      await this.#validatePath(this.#file, change.kind === "finish-course");
      await atomicReplace(this.path, text);
    } catch (error) {
      this.#refusal = error;
      throw error;
    }
    this.#file = deepFreeze(saved);
    this.#view = deepFreeze(toView(this.#file));
    return withView(result, this.#view);
  }
}

function courseStamps(input: Parameters<RecordStore["createLearning"]>[0]) {
  const { courseBuild, courseChainStart, courseEvidencePolicy } = input;
  return {
    ...(courseBuild === undefined ? {} : { courseBuild }),
    ...(courseChainStart === undefined ? {} : { courseChainStart }),
    ...(courseEvidencePolicy ? { courseEvidencePolicy } : {}),
  };
}

/** Creation stamps of a new learning session; practice carries none of them. */
function learningStamps(input: {
  readonly contextLayout?: "event-anchored";
  readonly mechanics: SessionFile["mechanics"];
}): Pick<
  SessionFile,
  "contextLayout" | "probeConclusionPolicy" | "probePolicy"
> {
  return {
    ...(input.contextLayout
      ? {
          contextLayout: {
            kind: "event-anchored" as const,
            version: 1 as const,
          },
        }
      : {}),
    ...(input.mechanics === "choice"
      ? {
          probeConclusionPolicy: {
            kind: "answer-evidence" as const,
            version: 1 as const,
          },
        }
      : {}),
    probePolicy: { kind: "source-grounded" as const, version: 1 as const },
  };
}

function summaryWaiting(
  view: RecordView
): SavedLearningSessionSummary["waiting"] {
  if (view.questions.some((question) => question.kind === "pending")) {
    return "answer";
  }
  if (view.turn.kind === "unfinished") {
    return;
  }
  const recovery = recordRecovery(view);
  switch (recovery.kind) {
    case "continue-required":
    case "reply-aborted":
    case "teacher-pending":
      return "reply";
    case "reply-failed":
    case "reply-missing":
    case "reply-stalled":
      return "retry";
    case "none": {
      const last = view.practice
        ? practiceExchanges(view.entries, view.practice).at(-1)
        : undefined;
      return last && !last.conclusion ? "answer" : undefined;
    }
    default: {
      const exhaustive: never = recovery;
      return exhaustive;
    }
  }
}

class Store implements RecordStore {
  readonly #root: string;
  readonly #labsRoot: string;
  readonly #lease: number;
  readonly #handles = new Map<SessionId, Handle>();
  #lane: Promise<unknown> = Promise.resolve();
  #closed: Promise<void> | undefined;
  #progress: ProgressFile | undefined;
  #progressFailure: unknown;

  constructor(labsRoot: string, root: string, lease: number) {
    this.#labsRoot = labsRoot;
    this.#root = root;
    this.#lease = lease;
  }

  createLearning(
    input: Parameters<RecordStore["createLearning"]>[0]
  ): Promise<RecordHandle> {
    return this.#serial(() => this.#createLearning(input));
  }

  reviewInbox(): Promise<ReturnType<typeof reviewInbox>> {
    return this.#serial(async () => {
      try {
        this.#progress = await this.#readProgress();
        this.#progressFailure = undefined;
        return reviewInbox(this.#progress);
      } catch (error) {
        this.#progressFailure = error;
        throw error;
      }
    });
  }

  review(command: ReviewCommand, now = Date.now()): Promise<ReviewOutcome> {
    const own = structuredClone(command);
    return this.#serial(async () => {
      if (this.#progressFailure !== undefined) {
        throw new ReviewError("unavailable", { cause: this.#progressFailure });
      }
      this.#progress ??= await this.#readProgress();
      const source = await this.#reviewSource(own, this.#progress);
      const next = applyReview(this.#progress, own, now, randomUUID(), source);
      if (next.file !== this.#progress) {
        try {
          const path = await this.#progressPath(true);
          const text = JSON.stringify(next.file);
          decodeProgress(JSON.parse(text));
          await atomicReplace(path, `${text}\n`, 0o600);
        } catch (error) {
          this.#progressFailure = error;
          throw error;
        }
        this.#progress = next.file;
      }
      return next.outcome;
    });
  }

  async #reviewSource(
    command: ReviewCommand,
    file: ProgressFile
  ): Promise<SourceQuestion | undefined> {
    if (
      command.kind !== "enroll" ||
      file.receipts.some((r) => r.id === command.id) ||
      file.items.some(
        (i) =>
          i.sessionId === command.sessionId &&
          i.questionId === command.questionId
      )
    ) {
      return undefined;
    }
    if (!isSessionId(command.sessionId)) {
      throw new ReviewError("invalid");
    }
    try {
      const saved = await this.#findLearning(command.sessionId);
      if (!saved) {
        throw new ReviewError("missing");
      }
      const source = toView(saved.file).questions.find(
        (q) => q.entry.id === command.questionId
      );
      if (!source) {
        throw new ReviewError("missing");
      }
      return source;
    } catch (error) {
      if (error instanceof ReviewError) {
        throw error;
      }
      throw new ReviewError("unavailable", { cause: error });
    }
  }

  async #progressPath(create: boolean): Promise<string> {
    const directory = await this.#learningChild(this.#root, "review", create);
    if (!directory) {
      return join(this.#root, "review", "progress.json");
    }
    const path = join(directory, "progress.json");
    const entry = await lstat(path).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) {
        return;
      }
      throw error;
    });
    if (
      entry &&
      (!entry.isFile() ||
        entry.isSymbolicLink() ||
        (await realpath(path)) !== path)
    ) {
      throw new ReviewError("unavailable");
    }
    return path;
  }

  async #readProgress(): Promise<ProgressFile> {
    try {
      const path = await this.#progressPath(false);
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (error) {
        if (isErrno(error, "ENOENT")) {
          return emptyProgress();
        }
        throw error;
      }
      const file = decodeProgress(JSON.parse(text));
      const missing = new Set<string>();
      // A missing source must never offer review or replay a receipt with its copied key.
      // Do not treat an unreadable/corrupt but present source as deleted.
      const { directories, unavailable } =
        await this.#sessionDirectories(false);
      // An unavailable owner might still contain any of these sources. Absence is not proven,
      // so keep their items, attempts and receipts unchanged rather than persisting data loss.
      if (unavailable) {
        return file;
      }
      await Promise.all(
        [...new Set(file.items.map((item) => item.sessionId))].map(
          async (id) => {
            if (!isSessionId(id)) {
              missing.add(id);
              return;
            }
            const present = await Promise.all(
              directories.map(async (directory) => {
                const sourcePath = await Store.#learningPath(directory, id);
                return lstat(sourcePath)
                  .then(() => true)
                  .catch((error: unknown) => {
                    if (isErrno(error, "ENOENT")) {
                      return false;
                    }
                    throw error;
                  });
              })
            );
            if (!present.some(Boolean)) {
              missing.add(id);
            }
          }
        )
      );
      return withoutSessions(file, missing);
    } catch (error) {
      throw new ReviewError("unavailable", { cause: error });
    }
  }

  /** The store lease excludes other backends; the store lane excludes review/create/open,
   * and closing the handle drains and refuses any outstanding record writes before unlink. */
  deleteLearning(id: SessionId): Promise<boolean> {
    return this.#serial(async () => {
      if (!isSessionId(id)) {
        return false;
      }
      const found = await this.#findLearning(id);
      if (!found) {
        return false;
      }
      if (courseLesson(found.file.entries)) {
        throw new RecordAccessError(
          "course-attempt",
          "Course attempts cannot be deleted."
        );
      }
      const handle = this.#handles.get(id);
      await handle?.close();
      this.#handles.delete(id);
      // Clean the aggregate first. A crash can lose reviews of an intact session, but cannot
      // leave a partial/unreadable record. Missing-source reviews are also filtered on read.
      const progress = await this.#readProgress();
      const next = withoutSessions(progress, new Set([id]));
      if (next !== progress) {
        await atomicReplace(
          await this.#progressPath(true),
          `${JSON.stringify(next)}\n`,
          0o600
        );
      }
      this.#progress = next;
      this.#progressFailure = undefined;
      await this.#validateLearningPath(found.path, id);
      await removeStaleTemps(found.path);
      await rm(found.path);
      await syncDirectory(dirname(found.path));
      return true;
    });
  }

  async #courseRecord(
    course: string,
    lesson: string,
    session: SessionId,
    allowMissingFinalCards = false
  ) {
    const found = await this.#findLearning(session, allowMissingFinalCards);
    if (!found) {
      // A missing live owner must not turn a retry into creation of a fresh record.
      if (this.#handles.has(session)) {
        throw new RecordAccessError(
          "stale-attempt",
          "The course attempt lost its owner."
        );
      }
      return;
    }
    const packet = courseLesson(found.file.entries);
    if (packet?.course === course && packet.lesson === lesson) {
      return found.file;
    }
  }

  readCourseAttempt(
    course: string,
    lesson: string,
    session: SessionId
  ): ReturnType<RecordStore["readCourseAttempt"]> {
    return this.#serial(async () => {
      if (
        !(
          courseNamePattern.test(course) &&
          courseLessonPattern.test(lesson) &&
          isSessionId(session)
        )
      ) {
        return;
      }
      const file = await this.#courseRecord(course, lesson, session);
      return file && toView(file);
    });
  }

  readCourseHistory(
    course: string,
    lesson: string,
    allowMissingFinalCards = false
  ): ReturnType<RecordStore["readCourseHistory"]> {
    return this.#serial(async () => {
      if (
        !(courseNamePattern.test(course) && courseLessonPattern.test(lesson))
      ) {
        return [];
      }
      const result: RecordView[] = [];
      for (let attempt = 1; ; attempt += 1) {
        const id = learningSessionIdFor(
          attemptCreateId(course, lesson, attempt)
        );
        // biome-ignore lint/performance/noAwaitInLoops: The first absent generation ends the chain.
        const file = await this.#courseRecord(
          course,
          lesson,
          id,
          allowMissingFinalCards
        );
        if (!file) {
          break;
        }
        const view = toView(file);
        const prior = result.at(-1)?.courseAttempt;
        if (
          !view.courseAttempt ||
          (prior && !prior.seal) ||
          !followsCourseAttempt(view.courseAttempt, prior)
        ) {
          throw new RecordFileError(
            "The course attempt history is inconsistent."
          );
        }
        result.push(view);
      }
      const directory = await this.#courseDirectory(course, false);
      if (directory) {
        // Refuse a broken chain rather than filling a hole with a new attempt.
        const known = new Set(result.map(({ id }) => id));
        const entries = await readdir(directory);
        const orphan = await Promise.all(
          entries.map((name) => {
            const id = name.slice(0, -5);
            return name.endsWith(".json") && isSessionId(id) && !known.has(id)
              ? this.#courseRecord(course, lesson, id, true)
              : undefined;
          })
        );
        if (orphan.some(Boolean)) {
          throw new RecordFileError(
            "A course attempt's predecessor is missing."
          );
        }
      }
      return result;
    });
  }

  lessonFor(id: SessionId): ReturnType<RecordStore["lessonFor"]> {
    return this.#serial(async () => {
      if (!isSessionId(id)) {
        return;
      }
      // Used to locate a course attempt before its ordinary open can repair a lost card.
      const found = await this.#findLearning(id, true);
      if (!found) {
        return;
      }
      const lesson = courseLesson(found.file.entries);
      return lesson ? { course: lesson.course, lesson: lesson.lesson } : null;
    });
  }

  readCourseProgress(
    course: string,
    lessons: readonly string[],
    mode: "page" | "list"
  ): ReturnType<RecordStore["readCourseProgress"]> {
    return this.#serial(async () => {
      const attempts = await this.#courseAttempts(
        course,
        lessons,
        mode === "page"
      ).catch((error: unknown) => {
        if (unavailableRecord(error)) {
          return null;
        }
        throw error;
      });
      if (mode === "list") {
        return { attempts };
      }
      const claims = await this.#readCourseClaims(course).catch(
        (error: unknown) => {
          if (unavailableRecord(error)) {
            return null;
          }
          throw error;
        }
      );
      return claims === undefined ? { attempts } : { attempts, claims };
    });
  }

  async #courseAttempts(
    course: string,
    lessons: readonly string[],
    includeEvidence: boolean
  ): Promise<readonly CourseAttemptListing[]> {
    const directory = await this.#courseDirectory(course, false);
    const { files, local } = await this.#learningOwnerIndex(directory);
    this.#assertCourseOwners(course, lessons, directory, files);
    if (!directory) {
      return [];
    }
    return Promise.all(
      local.map((id) => {
        if (files.get(id) !== directory) {
          throw new RecordFileError(
            "The course attempt has more than one owner."
          );
        }
        return Store.#readCourseListing(course, directory, id, includeEvidence);
      })
    );
  }

  async #learningOwnerIndex(currentDirectory: string | undefined) {
    const { directories } = await this.#sessionDirectories(false);
    // Index names, not contents, once per canonical owner. A duplicate id
    // must be refused even if only one of its records is readable.
    const owners = await Promise.all(
      directories.map(async (path) => ({ names: await readdir(path), path }))
    );
    const files = new Map<SessionId, string | null>();
    const local: SessionId[] = [];
    for (const { names, path } of owners) {
      for (const name of names) {
        const id = name.slice(0, -5);
        if (name.endsWith(".json") && isSessionId(id)) {
          files.set(id, files.has(id) ? null : path);
          if (path === currentDirectory) {
            local.push(id);
          }
        }
      }
    }
    return { files, local };
  }

  #assertCourseOwners(
    course: string,
    lessons: readonly string[],
    directory: string | undefined,
    files: ReadonlyMap<SessionId, string | null>
  ) {
    for (const lesson of lessons) {
      for (let ordinal = 1; ; ordinal += 1) {
        const id = learningSessionIdFor(
          attemptCreateId(course, lesson, ordinal)
        );
        const owner = files.get(id);
        if (owner === undefined && !this.#handles.has(id)) {
          break;
        }
        if (!owner || owner !== directory) {
          throw new RecordFileError(
            "The course attempt lost its canonical owner."
          );
        }
      }
    }
  }

  static async #readCourseListing(
    course: string,
    directory: string,
    id: SessionId,
    includeEvidence: boolean
  ): Promise<CourseAttemptListing> {
    const path = await Store.#learningPath(directory, id);
    const file = await readRecord(path, false);
    if (!file) {
      throw new RecordFileError("The course attempt lost its owner.");
    }
    Store.#learningIdentity(file, id);
    const lesson = courseLesson(file.entries);
    const attempt = lesson && courseAttempt(file, lesson);
    if (!attempt || lesson?.course !== course) {
      throw new RecordFileError("The course attempt has the wrong owner.");
    }
    const { build, chainStart, ordinal, seal } = attempt;
    const { revision, updatedAt } = file;
    const result = seal?.result;
    const scoring =
      result && includeEvidence
        ? {
            answers: file.courseEvidencePolicy
              ? courseAnswerEvidence(file.entries)
              : [],
            observed: result.status === "observed",
            outcomes: result.outcomes,
          }
        : undefined;
    return {
      chainStart,
      ordinal,
      ...(build === undefined ? {} : { build }),
      lesson,
      ...(result
        ? {
            result: {
              attempt: result.attempt,
              finishedAt: result.finishedAt,
              session: result.session,
              state: result.state,
            },
          }
        : {}),
      ...(scoring ? { scoring } : {}),
      revision,
      session: id,
      updatedAt,
    };
  }

  async #claimPath(course: string): Promise<string | undefined> {
    const owner = await this.#courseOwner(course);
    if (!owner) {
      return;
    }
    const path = join(owner, "progress.json");
    const entry = await lstat(path).catch((error: unknown) => {
      if (!isErrno(error, "ENOENT")) {
        throw error;
      }
    });
    if (entry && (!entry.isFile() || (await realpath(path)) !== path)) {
      throw new RecordFileError(
        "The course claims file must be a canonical regular file."
      );
    }
    return path;
  }

  async #readCourseClaims(course: string, path?: string) {
    const file = path ?? (await this.#claimPath(course));
    if (file) {
      try {
        return decodeCourseClaims(course, await readFile(file, "utf8"));
      } catch (error) {
        if (!isErrno(error, "ENOENT")) {
          throw error;
        }
      }
    }
  }

  setCourseClaim(
    input: Parameters<RecordStore["setCourseClaim"]>[0]
  ): Promise<void> {
    const { assertCurrent, build, claimed, course, lesson } = input;
    return this.#serial(async () => {
      const path = await this.#claimPath(course);
      if (!path) {
        throw new RecordFileError("The course claims owner is missing.");
      }
      const saved = await this.#readCourseClaims(course, path);
      const isCurrent = saved?.build === build;
      const lessons = new Set(isCurrent ? saved.lessons : []);
      await assertCurrent();
      if (lessons.has(lesson) === claimed) {
        // A retry after an uncertain directory sync must ensure durability too.
        if (saved) {
          await syncDirectory(dirname(path));
        }
        return;
      }
      if (claimed) {
        lessons.add(lesson);
      } else {
        lessons.delete(lesson);
      }
      const next = checkedCourseClaims(course, {
        build,
        course,
        lessons: [...lessons].sort(),
        version: 1,
      });
      await atomicReplace(path, `${JSON.stringify(next)}\n`);
    });
  }

  listLearning(): Promise<StoredLearningSessions> {
    return this.#serial(() => this.#listLearning());
  }

  open(id: SessionId): ReturnType<RecordStore["open"]> {
    return this.#serial(() => this.#open(id));
  }

  list(): Promise<readonly StoredLab[]> {
    return this.#serial(() => this.#list());
  }

  readLab(lab: string): ReturnType<RecordStore["readLab"]> {
    return this.#serial(() => this.#readLab(lab));
  }

  close(): Promise<void> {
    this.#closed ??= this.#release();
    return this.#closed;
  }

  async #release(): Promise<void> {
    await this.#lane;
    await Promise.all([...this.#handles.values()].map((h) => h.close()));
    this.#handles.clear();
    closeSync(this.#lease);
  }

  #serial<T>(task: () => Promise<T>): Promise<T> {
    if (this.#closed !== undefined) {
      return Promise.reject(new Error("The session store is closed."));
    }
    const run = this.#lane.then(task);
    this.#lane = run.then(noop, noop);
    return run;
  }

  #live(id: SessionId): Handle | undefined {
    const handle = this.#handles.get(id);
    return handle?.usable ? handle : undefined;
  }

  async #adopt(
    id: SessionId,
    path: string,
    file: SessionFile
  ): Promise<{ readonly handle: Handle; readonly report: RepairReport }> {
    const { next, report } = repair(file, Date.now());
    const saved = next === file ? file : await save(path, next);
    const handle = new Handle(
      path,
      saved,
      (current, exact) => this.#validateHandlePath(path, id, current, exact),
      (lab) => this.#readLab(lab)
    );
    this.#handles.set(id, handle);
    return { handle, report };
  }

  async #learningChild(
    parent: string,
    name: string,
    create: boolean
  ): Promise<string | undefined> {
    if ((await realpath(this.#root)) !== this.#root) {
      throw new RecordAccessError(
        "invalid-lab",
        "The learning store no longer has its canonical owner."
      );
    }
    const candidate = join(parent, name);
    let entry = await lstat(candidate).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) {
        return;
      }
      throw error;
    });
    if (!(entry || create)) {
      return undefined;
    }
    if (!entry) {
      await mkdir(candidate, { mode: 0o700 });
      await syncDirectory(parent);
      entry = await lstat(candidate);
    }
    if (
      !entry.isDirectory() ||
      entry.isSymbolicLink() ||
      (await realpath(candidate)) !== candidate ||
      !contains(this.#root, candidate)
    ) {
      throw new RecordAccessError(
        "invalid-lab",
        "The learning store must be a contained canonical directory."
      );
    }
    return candidate;
  }

  /** Canonical session owners for lookup and deletion. The sidebar separately selects
   * top-level lessons, while course attempts stay with their owning course. */
  async #sessionDirectories(create: boolean): Promise<{
    readonly directories: readonly string[];
    readonly unavailable: boolean;
  }> {
    let unavailable = false;
    const directory = await this.#learningChild(this.#root, "lessons", create);
    const directories = directory ? [directory] : [];
    const courses = await this.#learningChild(this.#root, "courses", false);
    if (courses) {
      const owners = await Promise.all(
        (await readdir(courses))
          .filter((name) => courseNamePattern.test(name))
          .map(async (name) => {
            try {
              return await this.#courseDirectory(name, false);
            } catch (error) {
              // Never follow a faulty course owner; unrelated typed-goal paths remain usable.
              if (unavailableRecord(error)) {
                unavailable = true;
                return;
              }
              throw error;
            }
          })
      );
      directories.push(...owners.filter((owner) => owner !== undefined));
    }
    return { directories, unavailable };
  }

  static async #learningPath(
    directory: string,
    id: SessionId
  ): Promise<string> {
    const path = join(directory, `${id}.json`);
    const entry = await lstat(path).catch((error: unknown) => {
      if (isErrno(error, "ENOENT")) {
        return;
      }
      throw error;
    });
    if (
      entry &&
      (!entry.isFile() ||
        entry.isSymbolicLink() ||
        (await realpath(path)) !== path)
    ) {
      throw new RecordAccessError(
        "invalid-lab",
        "The learning record must be a canonical regular file."
      );
    }
    return path;
  }

  static #learningIdentity(file: SessionFile, id: SessionId): void {
    if (file.id !== id || learningSessionIdFor(file.createId) !== id) {
      throw new RecordFileError("The learning record does not match its path.");
    }
  }

  async #validateLearningPath(path: string, id: SessionId): Promise<void> {
    const { directories } = await this.#sessionDirectories(false);
    const directory = directories.find((owner) => owner === dirname(path));
    if (!directory || (await Store.#learningPath(directory, id)) !== path) {
      throw new RecordAccessError(
        "invalid-lab",
        "The learning record no longer has its canonical owner."
      );
    }
  }

  async #validateHandlePath(
    path: string,
    id: SessionId,
    current: SessionFile,
    exact: boolean
  ) {
    await this.#validateLearningPath(path, id);
    if (exact) {
      const found = await this.#findLearning(id);
      if (found?.path !== path || !isDeepStrictEqual(found.file, current)) {
        throw new RecordAccessError(
          "stale-attempt",
          "The saved attempt no longer matches the open one."
        );
      }
    } else if (
      current.entries[0]?.kind === "user" &&
      current.entries[0].origin === "lesson-material"
    ) {
      // Do not resurrect a course attempt whose owner disappeared between commands.
      await lstat(path);
    }
  }

  #creationDirectory(courseId?: string): Promise<string | undefined> {
    return courseId
      ? this.#courseDirectory(courseId, true)
      : this.#learningChild(this.#root, "lessons", true);
  }

  async #courseOwner(courseId: string): Promise<string | undefined> {
    if (!courseNamePattern.test(courseId)) {
      throw new Error("Invalid course identity.");
    }
    const courses = await this.#learningChild(this.#root, "courses", false);
    return courses && this.#learningChild(courses, courseId, false);
  }

  async #courseDirectory(
    courseId: string,
    create: boolean
  ): Promise<string | undefined> {
    const course = await this.#courseOwner(courseId);
    return course ? this.#learningChild(course, "lessons", create) : undefined;
  }

  async #createLearning(
    input: Parameters<RecordStore["createLearning"]>[0]
  ): Promise<RecordHandle> {
    if (!input.createId) {
      throw new Error("createId must not be empty.");
    }
    const id = learningSessionIdFor(input.createId);
    const live = this.#live(id);
    if (live) {
      await this.#validateLearningPath(live.path, id);
      if (
        !live.sameCreation(
          input.createId,
          input.mechanics,
          input.practiceFrom,
          input.lesson
        )
      ) {
        throw new RecordAccessError(
          "id-reused",
          "The learning createId names a different creation request."
        );
      }
      return live;
    }
    const found = await this.#findLearning(id, true);
    if (found) {
      const { file: existing, path } = found;
      await removeStaleTemps(path);
      if (
        existing.createId !== input.createId ||
        existing.mechanics !== input.mechanics ||
        existing.practice?.source !== input.practiceFrom ||
        courseLesson(existing.entries)?.course !== input.lesson?.course ||
        courseLesson(existing.entries)?.lesson !== input.lesson?.lesson
      ) {
        throw new RecordAccessError(
          "id-reused",
          "The learning createId names a different creation request."
        );
      }
      return (await this.#adopt(id, path, existing)).handle;
    }
    const directory = await this.#creationDirectory(input.lesson?.course);
    if (!directory) {
      throw new Error("The learning directory was not created.");
    }
    const path = await Store.#learningPath(directory, id);
    await removeStaleTemps(path);
    let practice: SessionFile["practice"];
    if (input.practiceFrom) {
      const parent = await this.#open(input.practiceFrom);
      const source = parent?.record.view();
      if (!source || source.practice || !source.currentPlan) {
        throw new RecordAccessError(
          "invalid-lab",
          "Practice needs an existing learning session with a saved plan."
        );
      }
      const { tree } = source.currentPlan;
      practice = {
        assessment: JSON.stringify(source.phaseEvents.at(-1)?.assessment ?? {}),
        edges: tree.edges.map(({ from, to }) => ({ from, to })),
        nodes: tree.nodes.map(({ id: nodeId, title }) => ({
          id: nodeId,
          title,
        })),
        source: source.id,
        taught: source.entries
          .filter((entry) => entry.kind === "assistant")
          .flatMap((entry) =>
            entry.kind === "assistant"
              ? entry.message.content
                  .filter((block) => block.type === "text")
                  .map((block) => block.text)
              : []
          )
          .join("\n\n"),
        title: source.title ?? "Learning",
      };
    }
    const now = Date.now();
    const file: SessionFile = {
      commands: [],
      createdAt: now,
      createId: input.createId,
      entries: input.lesson
        ? [
            {
              id: "lesson-material",
              kind: "user",
              message: {
                content: JSON.stringify(input.lesson),
                role: "user",
                timestamp: now,
              },
              origin: "lesson-material",
            },
          ]
        : [],
      id,
      kind: practice ? "practice" : "learning",
      mechanics: input.mechanics,
      ...(practice ? { practice } : learningStamps(input)),
      ...courseStamps(input),
      revision: 1,
      turn: { kind: "none" },
      updatedAt: now,
      version: 2,
    };
    const handle = new Handle(
      path,
      await save(path, file),
      (current, exact) => this.#validateHandlePath(path, id, current, exact),
      (lab) => this.#readLab(lab)
    );
    this.#handles.set(id, handle);
    return handle;
  }

  async #findLearning(
    id: SessionId,
    allowMissingFinalCards = false
  ): Promise<{ path: string; file: SessionFile } | undefined> {
    const { directories } = await this.#sessionDirectories(false);
    const found = await Promise.all(
      directories.map(async (directory) => {
        const path = await Store.#learningPath(directory, id);
        const exists = await lstat(path).catch((error: unknown) => {
          if (isErrno(error, "ENOENT")) {
            return;
          }
          throw error;
        });
        return exists ? path : undefined;
      })
    );
    const matches = found.filter((item) => item !== undefined);
    if (matches.length > 1) {
      throw new RecordFileError("The learning record has more than one owner.");
    }
    const [path] = matches;
    if (!path) {
      return undefined;
    }
    // The other owners are checked only for this id, never decoded or repaired.
    const file = await readRecord(path, allowMissingFinalCards);
    if (!file) {
      return undefined;
    }
    Store.#learningIdentity(file, id);
    const lesson = courseLesson(file.entries);
    if (
      lesson &&
      dirname(path) !== (await this.#courseDirectory(lesson.course, false))
    ) {
      throw new RecordFileError("The course attempt has the wrong owner.");
    }
    return { file, path };
  }

  async #listLearning(): Promise<StoredLearningSessions> {
    const directory = await this.#learningChild(this.#root, "lessons", false);
    const names = (directory ? await readdir(directory) : []).filter((name) =>
      name.endsWith(".json")
    );
    const results = await Promise.all(
      names.map(async (name) => {
        const id = name.slice(0, -5);
        if (!isSessionId(id)) {
          return;
        }
        try {
          const found = await this.#findLearning(id);
          if (!found) {
            return;
          }
          const { file } = found;
          // Project the same repair as open without saving it or changing summary dates.
          // Live handles already own their state; their unfinished ticket is running.
          const view =
            this.#live(id)?.view() ?? toView(repair(file, file.updatedAt).next);
          const waiting = summaryWaiting(view);
          return {
            ...(waiting ? { waiting } : {}),
            createdAt: file.createdAt,
            id,
            mechanics: file.mechanics,
            phase: view.practice
              ? ("practice" as const)
              : learningPhase(file.entries),
            revision: file.revision,
            title: view.title ?? learningTitle(file.entries),
            updatedAt: file.updatedAt,
          };
        } catch (error) {
          if (
            error instanceof RecordFileError ||
            error instanceof RecordAccessError ||
            isErrno(error, "ENOENT")
          ) {
            return;
          }
          throw error;
        }
      })
    );
    const learningSessions = results
      .filter((item): item is SavedLearningSessionSummary => item !== undefined)
      .sort(
        (a, b) =>
          b.updatedAt - a.updatedAt ||
          b.createdAt - a.createdAt ||
          a.id.localeCompare(b.id)
      );
    return {
      learningSessions,
      unavailableLearningSessions: names.length - learningSessions.length,
    };
  }

  async #open(id: SessionId): ReturnType<RecordStore["open"]> {
    if (!isSessionId(id)) {
      return null;
    }
    const live = this.#live(id);
    if (live) {
      return { record: live, repair: noRepair };
    }
    const found = await this.#findLearning(id, true);
    if (!found) {
      return null;
    }
    const { path, file } = found;
    await removeStaleTemps(path);
    const { handle, report } = await this.#adopt(id, path, file);
    return { record: handle, repair: report };
  }

  async #labDirectory(lab: string): Promise<string> {
    if (!labNamePattern.test(lab)) {
      throw new RecordAccessError(
        "invalid-lab",
        `${JSON.stringify(lab)} is not a lab name.`
      );
    }
    const labDirectory = join(this.#labsRoot, lab);
    const found = await stat(labDirectory).catch((error: unknown) => {
      if (isErrno(error, "ELOOP")) {
        throw new RecordAccessError(
          "invalid-lab",
          "The lab directory contains a symlink loop.",
          { cause: error }
        );
      }
      if (isErrno(error, "ENOENT")) {
        return;
      }
      throw error;
    });
    if (!found?.isDirectory()) {
      throw new RecordAccessError("missing-lab", `Lab ${lab} does not exist.`);
    }
    const realLab = await realpath(labDirectory);
    if (!contains(this.#labsRoot, realLab)) {
      throw new RecordAccessError(
        "invalid-lab",
        `Lab ${lab} resolves outside the labs directory.`
      );
    }
    return realLab;
  }

  async #labs(): Promise<string[]> {
    return (await readdir(this.#labsRoot, { withFileTypes: true }))
      .filter((lab) => lab.isDirectory() && labNamePattern.test(lab.name))
      .map((lab) => lab.name)
      .sort();
  }

  static async #recordPath(
    directory: string,
    name: string
  ): Promise<string | undefined> {
    const candidate = join(directory, name);
    const entry = await stat(candidate).catch((error: unknown) => {
      if (isErrno(error, "ENOENT") || isErrno(error, "ELOOP")) {
        return;
      }
      throw error;
    });
    if (!entry?.isFile()) {
      return undefined;
    }
    const path = await realpath(candidate);
    return contains(directory, path) ? path : undefined;
  }

  async #readLab(id: string): ReturnType<RecordStore["readLab"]> {
    const directory = await this.#labDirectory(id);
    const specPath = await Store.#recordPath(directory, "spec.md");
    if (!specPath) {
      throw new RecordAccessError(
        "missing-lab",
        `Lab ${id} has no contained regular spec.`
      );
    }
    try {
      return { id, spec: await readFile(specPath, "utf8") };
    } catch (error) {
      if (isErrno(error, "ENOENT")) {
        // biome-ignore lint/style/useErrorCause: RecordAccessError forwards its third argument to Error options.
        throw new RecordAccessError("missing-lab", `Lab ${id} has no spec.`, {
          cause: error,
        });
      }
      throw error;
    }
  }

  async #listedLab(id: string): Promise<StoredLab | undefined> {
    try {
      const { spec } = await this.#readLab(id);
      return { id, spec };
    } catch (error) {
      if (error instanceof RecordAccessError || isErrno(error, "ENOENT")) {
        return undefined;
      }
      throw error;
    }
  }

  async #list(): Promise<readonly StoredLab[]> {
    const labs = await Promise.all(
      (await this.#labs()).map((id) => this.#listedLab(id))
    );
    return labs
      .filter((lab): lab is StoredLab => lab !== undefined)
      .sort((a, b) => a.id.localeCompare(b.id));
  }
}

function acquireLease(root: string): number {
  try {
    return openSync(
      root,
      // biome-ignore lint/suspicious/noBitwiseOperators: open(2) flags are a bit set.
      constants.O_RDONLY | constants.O_DIRECTORY | O_EXLOCK | O_NONBLOCK
    );
  } catch (error) {
    if (isErrno(error, "EAGAIN") || isErrno(error, "EWOULDBLOCK")) {
      throw new Error(`Another backend holds the session store at ${root}.`, {
        cause: error,
      });
    }
    throw error;
  }
}

/** The lease is a kernel flock on the learning folder, so a killed backend never leaves a stale lock.
 * Callers admit/create the learning folder before opening the store. Labs are read-only specs. */
export async function openLeasedStore(
  labsDirectory: string,
  learningDirectory: string
): Promise<RecordStore> {
  if (process.platform !== "darwin") {
    throw new Error(
      "The session store lease needs macOS open(2) O_EXLOCK; this platform is not supported."
    );
  }
  const labsRoot = await realpath(labsDirectory);
  const root = await realpath(learningDirectory);
  return new Store(labsRoot, root, acquireLease(root));
}
