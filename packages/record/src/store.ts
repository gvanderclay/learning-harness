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
import { createdFile, decodeFile, type SessionFile } from "./file.ts";
import { isSessionId, learningSessionIdFor, sessionIdFor } from "./ids.ts";
import {
  type CommandId,
  type CommitResult,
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
  type SavedSessionSummary,
  type SessionId,
  type StoredLab,
  type StoredLearningSessions,
} from "./index.ts";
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

const labNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const pidPattern = /^\d+$/u;

const noop = (): undefined => undefined;

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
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

export async function atomicReplace(
  path: string,
  text: string,
  noFollow = false
): Promise<void> {
  try {
    const temp = `${path}.${process.pid}.tmp`;
    const flags = noFollow
      ? // biome-ignore lint/suspicious/noBitwiseOperators: open(2) flags are a bit set; never follow a neutral temp-file symlink.
        constants.O_WRONLY |
        constants.O_CREAT |
        constants.O_TRUNC |
        constants.O_NOFOLLOW
      : "w";
    const file = await open(temp, flags);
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
  await atomicReplace(path, text, file.version === 2);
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

async function readRecord(path: string): Promise<SessionFile | undefined> {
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
  return decodeFile(value);
}

function assertRecordIdentity(
  file: SessionFile,
  id: SessionId,
  lab: string
): void {
  if (
    file.version !== 1 ||
    file.id !== id ||
    file.lab !== lab ||
    sessionIdFor(lab, file.createId) !== id
  ) {
    throw new RecordFileError("The session record does not match its path.");
  }
}

function assertSameCreation(
  existing: {
    readonly lab?: string;
    readonly mechanics: SessionFile["mechanics"];
  },
  input: Parameters<RecordStore["create"]>[0]
): void {
  if (existing.lab !== input.lab || existing.mechanics !== input.mechanics) {
    throw new RecordAccessError(
      "id-reused",
      `createId ${input.createId} already names a ${existing.mechanics} session of lab ${existing.lab}.`
    );
  }
}

class Handle implements RecordHandle {
  readonly #path: string;
  readonly #validatePath: (() => Promise<void>) | undefined;
  readonly #readLab:
    | ((lab: string) => Promise<{ id: string; spec: string }>)
    | undefined;
  #file: SessionFile;
  #view: RecordView;
  #refusal: unknown;
  #lane: Promise<unknown> = Promise.resolve();

  constructor(
    path: string,
    file: SessionFile,
    validatePath?: () => Promise<void>,
    readLab?: (lab: string) => Promise<{ id: string; spec: string }>
  ) {
    this.#path = path;
    this.#validatePath = validatePath;
    this.#readLab = readLab;
    this.#file = deepFreeze(file);
    this.#view = deepFreeze(toView(this.#file));
  }

  sameCreation(createId: string, mechanics: SessionFile["mechanics"]): boolean {
    return (
      this.#file.createId === createId && this.#file.mechanics === mechanics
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
      this.#file.version === 2 &&
      !this.#file.association
    ) {
      if (!this.#readLab) {
        throw new Error("No contained lab reader is available.");
      }
      // Direct loader: using Store.#serial here would deadlock close(), which awaits this handle.
      labContext = await this.#readLab(change.input.lab);
    }
    const { next, result } = reduce(this.#file, change, labContext);
    if (next === this.#file) {
      return withView(result, this.#view);
    }
    const { saved, text } = encodeReadable(next);
    try {
      await this.#validatePath?.();
      await atomicReplace(this.#path, text, this.#file.version === 2);
    } catch (error) {
      this.#refusal = error;
      throw error;
    }
    this.#file = deepFreeze(saved);
    this.#view = deepFreeze(toView(this.#file));
    return withView(result, this.#view);
  }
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
      return "retry";
    case "none":
      return;
    default: {
      const exhaustive: never = recovery;
      return exhaustive;
    }
  }
}

function summaryPhase(file: SessionFile): "probe" | "plan" | "teach" {
  if (file.version === 2) {
    return learningPhase(file.entries);
  }
  return toView(file).phaseEvents.length > 0 ? "plan" : "probe";
}

class Store implements RecordStore {
  readonly #root: string;
  readonly #lease: number;
  readonly #handles = new Map<SessionId, Handle>();
  #lane: Promise<unknown> = Promise.resolve();
  #closed: Promise<void> | undefined;

  constructor(root: string, lease: number) {
    this.#root = root;
    this.#lease = lease;
  }

  create(input: Parameters<RecordStore["create"]>[0]): Promise<RecordHandle> {
    return this.#serial(() => this.#create(input));
  }

  createLearning(
    input: Parameters<RecordStore["createLearning"]>[0]
  ): Promise<RecordHandle> {
    return this.#serial(() => this.#createLearning(input));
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
      file.version === 2
        ? () => this.#validateLearningPath(path, id)
        : undefined,
      (lab) => this.#readLab(lab)
    );
    this.#handles.set(id, handle);
    return { handle, report };
  }

  async #create(
    input: Parameters<RecordStore["create"]>[0]
  ): Promise<RecordHandle> {
    if (input.createId.length === 0) {
      throw new Error("createId must not be empty.");
    }
    const id = sessionIdFor(input.lab, input.createId);
    const directory = await this.#sessionsDirectory(input.lab);
    if (!directory) {
      throw new Error("The sessions directory was not created.");
    }
    const path = join(directory, `${id}.json`);
    const live = this.#live(id);
    if (live) {
      assertSameCreation(live.view(), input);
      return live;
    }
    await removeStaleTemps(path);
    const existing = await readRecord(path);
    if (existing) {
      assertRecordIdentity(existing, id, input.lab);
      assertSameCreation(existing, input);
      return (await this.#adopt(id, path, existing)).handle;
    }
    const now = Date.now();
    const file = createdFile({
      content: await input.initialMaterial(),
      createId: input.createId,
      id,
      lab: input.lab,
      mechanics: input.mechanics,
      now,
    });
    const handle = new Handle(path, await save(path, file));
    this.#handles.set(id, handle);
    return handle;
  }

  async #learningChild(
    parent: string,
    name: string,
    create: boolean
  ): Promise<string | undefined> {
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
      await mkdir(candidate);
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

  /** Validate each canonical parent before reading or creating its child. */
  async #learningDirectory(create: boolean): Promise<string | undefined> {
    const directory = await this.#learningChild(
      this.#root,
      ".learning-harness",
      create
    );
    return directory
      ? this.#learningChild(directory, "sessions", create)
      : undefined;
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
    if (
      file.version !== 2 ||
      file.id !== id ||
      learningSessionIdFor(file.createId) !== id
    ) {
      throw new RecordFileError("The learning record does not match its path.");
    }
  }

  async #validateLearningPath(path: string, id: SessionId): Promise<void> {
    const directory = await this.#learningDirectory(false);
    if (
      !directory ||
      directory !== dirname(path) ||
      (await Store.#learningPath(directory, id)) !== path
    ) {
      throw new RecordAccessError(
        "invalid-lab",
        "The learning record no longer has its canonical owner."
      );
    }
  }

  async #createLearning(
    input: Parameters<RecordStore["createLearning"]>[0]
  ): Promise<RecordHandle> {
    if (!input.createId) {
      throw new Error("createId must not be empty.");
    }
    const id = learningSessionIdFor(input.createId);
    const directory = await this.#learningDirectory(true);
    if (!directory) {
      throw new Error("The learning directory was not created.");
    }
    const path = await Store.#learningPath(directory, id);
    const live = this.#live(id);
    if (live) {
      if (!live.sameCreation(input.createId, input.mechanics)) {
        throw new RecordAccessError(
          "id-reused",
          "The learning createId names a different creation request."
        );
      }
      return live;
    }
    await removeStaleTemps(path);
    const existing = await readRecord(path);
    if (existing) {
      Store.#learningIdentity(existing, id);
      if (
        existing.createId !== input.createId ||
        existing.mechanics !== input.mechanics
      ) {
        throw new RecordAccessError(
          "id-reused",
          "The learning createId names a different creation request."
        );
      }
      return (await this.#adopt(id, path, existing)).handle;
    }
    const now = Date.now();
    const file: SessionFile = {
      commands: [],
      createdAt: now,
      createId: input.createId,
      entries: [],
      id,
      kind: "learning",
      mechanics: input.mechanics,
      revision: 1,
      turn: { kind: "none" },
      updatedAt: now,
      version: 2,
    };
    const handle = new Handle(
      path,
      await save(path, file),
      () => this.#validateLearningPath(path, id),
      (lab) => this.#readLab(lab)
    );
    this.#handles.set(id, handle);
    return handle;
  }

  async #findLearning(
    id: SessionId
  ): Promise<{ path: string; file: SessionFile } | undefined> {
    const directory = await this.#learningDirectory(false);
    if (!directory) {
      return undefined;
    }
    const path = await Store.#learningPath(directory, id);
    const file = await readRecord(path);
    if (!file) {
      return undefined;
    }
    Store.#learningIdentity(file, id);
    return { file, path };
  }

  async #listLearning(): Promise<StoredLearningSessions> {
    const directory = await this.#learningDirectory(false);
    if (!directory) {
      return { learningSessions: [], unavailableLearningSessions: 0 };
    }
    const names = (await readdir(directory)).filter((name) =>
      name.endsWith(".json")
    );
    const results = await Promise.all(
      names.map(async (name) => {
        const id = name.slice(0, -5);
        if (!(isSessionId(id) && id.startsWith("learning_"))) {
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
            phase: summaryPhase(file),
            revision: file.revision,
            title: learningTitle(file.entries),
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
    const found = id.startsWith("learning_")
      ? await this.#findLearning(id)
      : await this.#find(id);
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
    const labDirectory = join(this.#root, lab);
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
    if (!contains(this.#root, realLab)) {
      throw new RecordAccessError(
        "invalid-lab",
        `Lab ${lab} resolves outside the labs directory.`
      );
    }
    return realLab;
  }

  async #sessionsDirectory(
    lab: string,
    create = true
  ): Promise<string | undefined> {
    const realLab = await this.#labDirectory(lab);
    const sessions = join(realLab, "sessions");
    if (create) {
      const made = await mkdir(sessions, { recursive: true }).catch(
        (error: unknown) => {
          // An existing file or file symlink is classified by the same layout check as discovery.
          if (isErrno(error, "EEXIST")) {
            return;
          }
          throw error;
        }
      );
      if (made !== undefined) {
        await syncDirectory(realLab);
      }
    }
    const realSessions = await realpath(sessions).catch((error: unknown) => {
      if (!create && isErrno(error, "ENOENT")) {
        return;
      }
      if (isErrno(error, "ELOOP")) {
        throw new RecordAccessError(
          "invalid-lab",
          "The sessions directory contains a symlink loop."
        );
      }
      throw error;
    });
    if (!realSessions) {
      return undefined;
    }
    if (!contains(realLab, realSessions)) {
      throw new RecordAccessError(
        "invalid-lab",
        `Sessions of lab ${lab} resolve outside the lab.`
      );
    }
    if (!(await stat(realSessions)).isDirectory()) {
      throw new RecordAccessError(
        "invalid-lab",
        `Sessions of lab ${lab} are not a directory.`
      );
    }
    return realSessions;
  }

  async #labs(): Promise<string[]> {
    return (await readdir(this.#root, { withFileTypes: true }))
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

  async #locateRecord(
    lab: string,
    id: SessionId
  ): Promise<{ path: string; file: SessionFile } | undefined> {
    const directory = await this.#sessionsDirectory(lab, false).catch(
      (error: unknown) => {
        if (error instanceof RecordAccessError || isErrno(error, "ENOENT")) {
          return;
        }
        throw error;
      }
    );
    if (!directory) {
      return undefined;
    }
    const path = await Store.#recordPath(directory, `${id}.json`);
    const file = path ? await readRecord(path) : undefined;
    if (!(path && file)) {
      return undefined;
    }
    assertRecordIdentity(file, id, lab);
    return { file, path };
  }

  async #find(
    id: SessionId
  ): Promise<{ path: string; file: SessionFile } | undefined> {
    let failure: RecordFileError | undefined;
    for (const lab of await this.#labs()) {
      try {
        // biome-ignore lint/performance/noAwaitInLoops: a misplaced/corrupt candidate must not shadow its valid owner in a later lab.
        const found = await this.#locateRecord(lab, id);
        if (found) {
          return found;
        }
      } catch (error) {
        if (!(error instanceof RecordFileError)) {
          throw error;
        }
        failure ??= error;
      }
    }
    // Keep the original typed record error if candidates exist but none is a valid owner.
    if (failure) {
      throw failure;
    }
    return undefined;
  }

  static async #summary(
    directory: string,
    lab: string,
    name: string
  ): Promise<SavedSessionSummary | undefined> {
    const id = name.slice(0, -5);
    if (!isSessionId(id) || id.startsWith("learning_")) {
      return undefined;
    }
    try {
      const path = await Store.#recordPath(directory, name);
      const file = path ? await readRecord(path) : undefined;
      if (!file) {
        return undefined;
      }
      assertRecordIdentity(file, id, lab);
      return {
        createdAt: file.createdAt,
        id,
        mechanics: file.mechanics,
        phase: toView(file).phaseEvents.length > 0 ? "plan" : "probe",
        revision: file.revision,
        updatedAt: file.updatedAt,
      };
    } catch (error) {
      if (error instanceof RecordFileError || isErrno(error, "ENOENT")) {
        return undefined;
      }
      throw error;
    }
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
      const directory = await this.#sessionsDirectory(id, false);
      const names = directory
        ? (await readdir(directory)).filter((name) => name.endsWith(".json"))
        : [];
      const summaries = directory
        ? await Promise.all(
            names.map((name) => Store.#summary(directory, id, name))
          )
        : [];
      const sessions = summaries
        .filter((item): item is SavedSessionSummary => item !== undefined)
        .sort(
          (a, b) =>
            b.updatedAt - a.updatedAt ||
            b.createdAt - a.createdAt ||
            a.id.localeCompare(b.id)
        );
      return {
        id,
        sessions,
        spec,
        unavailableSessions: names.length - sessions.length,
      };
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
      .sort(
        (a, b) =>
          (b.sessions[0]?.updatedAt ?? 0) - (a.sessions[0]?.updatedAt ?? 0) ||
          a.id.localeCompare(b.id)
      );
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

/** The lease is a kernel flock on the labs directory, so a killed backend never leaves a stale lock. */
export async function openLeasedStore(
  labsDirectory: string
): Promise<RecordStore> {
  if (process.platform !== "darwin") {
    throw new Error(
      "The session store lease needs macOS open(2) O_EXLOCK; this platform is not supported."
    );
  }
  const root = await realpath(labsDirectory);
  return new Store(root, acquireLease(root));
}
