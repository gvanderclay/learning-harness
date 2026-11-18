import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  lstat,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rmdir,
  unlink,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { type Static, Type } from "typebox";
import { Value } from "typebox/value";

export type CourseRemovalAction = "reset" | "delete";
export class CourseRemovalError extends Error {
  constructor(
    readonlyCode:
      | "course-layout"
      | "course-busy"
      | "course-referenced"
      | "stale-course"
      | "stale-confirmation"
      | "course-recovery",
    options?: ErrorOptions
  ) {
    super(
      readonlyCode === "course-recovery"
        ? "Course removal needs reconciliation. Restart the backend before reopening the learning store."
        : readonlyCode,
      options
    );
    this.code = readonlyCode;
  }
  readonly code;
}

export const courseNamePattern = /^[a-z0-9][a-z0-9-]*-[a-f0-9]{8}$/u;
const epochName = ".attempt-epoch";
const attemptRootName = ".course-attempt-root";
const journalName = ".course-removal.json";
const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const fileId = "[0-9]+:[0-9]+:-?[0-9]+";
const stamp = `${fileId}:-?[0-9]+:-?[0-9]+:[0-9]+`;
const epochPattern = new RegExp(`^${uuid}$`, "u");

const entrySchema = Type.Object(
  {
    id: Type.String({ pattern: `^${fileId}$` }),
    kind: Type.Union([Type.Literal("directory"), Type.Literal("file")]),
    path: Type.String(),
    stamp: Type.String({ pattern: `^${stamp}$` }),
  },
  { additionalProperties: false }
);
const journalSchema = Type.Object(
  {
    action: Type.Union([Type.Literal("reset"), Type.Literal("delete")]),
    attemptRoot: Type.Optional(Type.String({ pattern: epochPattern.source })),
    course: Type.String({ pattern: courseNamePattern.source }),
    entries: Type.Array(entrySchema),
    epoch: Type.Optional(Type.String({ pattern: epochPattern.source })),
    id: Type.String({ pattern: epochPattern.source }),
    owner: Type.String({ pattern: `^${fileId}$` }),
    parent: Type.String({ pattern: `^${fileId}$` }),
    root: Type.String({ pattern: `^${fileId}$` }),
    version: Type.Literal(2),
  },
  { additionalProperties: false }
);
type Entry = Static<typeof entrySchema>;
type Journal = Static<typeof journalSchema>;
export type CourseRemovalPlan = Omit<Journal, "id" | "attemptRoot">;
export type CourseRemovalFault = (
  step: "intent" | "quarantined" | "cleanup" | "epoch" | "complete"
) => void | Promise<void>;

const builderFile = new RegExp(
  `^(?:build\\.json|course\\.(?:json|md)|review\\.md|stop(?:-[1-9][0-9]*)?\\.md|outline-${uuid}\\.json|chapter-[1-9][0-9]*-${uuid}\\.json|join-${uuid}\\.json)(?:\\.${uuid}\\.tmp)?$`,
  "u"
);
const chapterFile = new RegExp(
  `^[1-9][0-9]*\\.(?:json|md)(?:\\.${uuid}\\.tmp)?$`,
  "u"
);
const recordFile = /^learning_[a-f0-9]{32}\.json(?:\.[0-9]+\.tmp)?$/u;
const claimFile = /^progress\.json(?:\.[0-9]+\.tmp)?$/u;
const epochTemp = new RegExp(`^\\.attempt-epoch\\.${uuid}\\.tmp$`, "u");

function kindFor(path: string): Entry["kind"] | undefined {
  if (path === "chapters" || path === "lessons") {
    return "directory";
  }
  const [first, second, ...rest] = path.split("/");
  if (rest.length === 0 && first && second) {
    if (
      (first === "chapters" && chapterFile.test(second)) ||
      (first === "lessons" && recordFile.test(second))
    ) {
      return "file";
    }
  } else if (
    first &&
    second === undefined &&
    (builderFile.test(first) ||
      claimFile.test(first) ||
      first === epochName ||
      epochTemp.test(first))
  ) {
    return "file";
  }
}

function isProgressPath(path: string): boolean {
  return (
    path === "lessons" || path.startsWith("lessons/") || claimFile.test(path)
  );
}

export async function syncDirectory(path: string): Promise<void> {
  const directory = await open(
    path,
    constants.O_RDONLY + constants.O_DIRECTORY + constants.O_NOFOLLOW
  );
  try {
    await directory.sync();
  } finally {
    await directory.close();
  }
}

async function entryAt(path: string) {
  try {
    return await lstat(path, { bigint: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
  }
}

type DiskEntry = NonNullable<Awaited<ReturnType<typeof entryAt>>>;
const diskId = (entry: DiskEntry) =>
  `${entry.dev}:${entry.ino}:${entry.birthtimeNs}`;
const diskStamp = (entry: DiskEntry) =>
  `${diskId(entry)}:${entry.ctimeNs}:${entry.mtimeNs}:${entry.size}`;

async function checked(path: string, kind: Entry["kind"], device?: bigint) {
  const entry = await entryAt(path);
  if (
    !entry ||
    (kind === "directory"
      ? !entry.isDirectory()
      : !(entry.isFile() && entry.nlink === 1n)) ||
    (device !== undefined && entry.dev !== device) ||
    (await realpath(path)) !== path
  ) {
    throw new CourseRemovalError("course-layout");
  }
  return entry;
}

export async function rootIdentity(root: string): Promise<string> {
  return diskId(await checked(root, "directory"));
}

async function readMarker(path: string, device: bigint) {
  if (!(await entryAt(path))) {
    return;
  }
  await checked(path, "file", device);
  return (await readFile(path, "utf8")).trim();
}

export async function attemptRootAt(root: string, device: bigint) {
  const saved = await readMarker(join(root, attemptRootName), device);
  if (saved !== undefined && !epochPattern.test(saved)) {
    throw new CourseRemovalError("course-layout");
  }
  return saved;
}

export interface CourseGeneration {
  readonly allowLegacy: boolean;
  readonly epoch: string;
  readonly namespace: string;
}

async function generationAt(
  root: string,
  owner: string,
  course: string,
  device: bigint
): Promise<CourseGeneration | undefined> {
  const saved = await readMarker(join(owner, epochName), device);
  if (saved === undefined) {
    return;
  }
  const [phase, anchor, slug, epoch, ...extra] = saved.split(" ");
  if (
    (phase !== "initial" && phase !== "reset") ||
    !anchor ||
    anchor !== (await attemptRootAt(root, device)) ||
    slug !== course ||
    !epoch ||
    !epochPattern.test(epoch) ||
    extra.length
  ) {
    throw new CourseRemovalError("course-layout");
  }
  return {
    allowLegacy: phase === "initial",
    epoch,
    // No physical identity: a closed, complete store copy retains this scope.
    namespace: digest([anchor, course, phase, epoch]),
  };
}

const digest = (parts: readonly (string | null)[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export async function courseStorage(
  root: string,
  expectedRoot: string,
  course: string,
  display: boolean
) {
  if (!courseNamePattern.test(course)) {
    return;
  }
  const rootEntry = await checked(root, "directory");
  if (diskId(rootEntry) !== expectedRoot) {
    throw new CourseRemovalError("course-layout");
  }
  const parent = join(root, "courses");
  const path = join(parent, course);
  if (!(await entryAt(path))) {
    return;
  }
  const parentEntry = await checked(parent, "directory", rootEntry.dev);
  const owner = await checked(path, "directory", rootEntry.dev);
  const generation = await generationAt(
    root,
    path,
    course,
    rootEntry.dev
  ).catch((error: unknown) => {
    if (
      display &&
      error instanceof CourseRemovalError &&
      error.code === "course-layout"
    ) {
      return null;
    }
    throw error;
  });
  const resetEpoch =
    generation?.allowLegacy === false ? generation.epoch : null;
  return {
    device: rootEntry.dev,
    generation: generation ?? undefined,
    // Initial publication only establishes the durable namespace; it does not
    // reset progress or invalidate a previously displayed first-Start version.
    // The display-only invalid scope is never admitted to mutation.
    incarnation: digest([
      expectedRoot,
      diskId(parentEntry),
      diskId(owner),
      generation === null ? "unavailable" : resetEpoch,
    ]),
    path,
  };
}

export function hasCourseGeneration(owner: string): Promise<boolean> {
  return entryAt(join(owner, epochName)).then(Boolean);
}

/** Initialize an absent anchor only under the store lane/lease and after
 * checking for existing history and generation markers. If part of removal,
 * the caller must also hold the builder lock. */
export async function initializeAttemptRoot(root: string): Promise<string> {
  const anchor = randomUUID();
  await replace(join(root, attemptRootName), `${anchor}\n`);
  return anchor;
}

async function saveGeneration(
  owner: string,
  phase: "initial" | "reset",
  anchor: string,
  course: string,
  epoch: string
): Promise<void> {
  await replace(
    join(owner, epochName),
    `${phase} ${anchor} ${course} ${epoch}\n`
  );
}

/** The store lane/lease exclude competing app writers. This only bootstraps
 * an absent marker; Reset's rotation uses the removal journal and builder lock. */
export async function initializeCourseGeneration(
  owner: string,
  anchor: string,
  course: string
): Promise<void> {
  if (await hasCourseGeneration(owner)) {
    throw new CourseRemovalError("course-layout");
  }
  await saveGeneration(owner, "initial", anchor, course, randomUUID());
}

async function scan(
  path: string,
  device: bigint,
  prefix = "",
  include?: (name: string) => boolean
): Promise<Entry[]> {
  const names = (await readdir(path)).filter(
    (name) => !include || include(name)
  );
  const found = await Promise.all(
    names.sort().map(async (name) => {
      const relative = prefix + name;
      const kind = kindFor(relative);
      if (!kind) {
        throw new CourseRemovalError("course-layout");
      }
      const item = join(path, name);
      const entry = await checked(item, kind, device);
      const children =
        kind === "directory" ? await scan(item, device, `${relative}/`) : [];
      return [
        { id: diskId(entry), kind, path: relative, stamp: diskStamp(entry) },
        ...children,
      ];
    })
  );
  return found.flat();
}

export async function planCourseRemoval(
  root: string,
  expectedRoot: string,
  course: string,
  action: CourseRemovalAction
): Promise<CourseRemovalPlan> {
  if (!courseNamePattern.test(course)) {
    throw new CourseRemovalError("course-layout");
  }
  const base = await checked(root, "directory");
  if (diskId(base) !== expectedRoot) {
    throw new CourseRemovalError("course-layout");
  }
  const parent = join(root, "courses");
  const dir = join(parent, course);
  const owner = await checked(dir, "directory", base.dev);
  const epoch = (await generationAt(root, dir, course, base.dev))?.epoch;
  return {
    action,
    course,
    entries: await scan(dir, base.dev),
    ...(epoch === undefined ? {} : { epoch }),
    owner: diskId(owner),
    parent: diskId(await checked(parent, "directory", base.dev)),
    root: expectedRoot,
    version: 2,
  };
}

export async function hasCourseRemoval(root: string): Promise<boolean> {
  return Boolean(await entryAt(join(root, journalName)));
}

async function replace(path: string, text: string): Promise<void> {
  // Exclusive fresh inode: a stale temp, symlink or hard link cannot redirect a write.
  const temp = `${path}.${randomUUID()}.tmp`;
  const file = await open(temp, "wx", 0o600);
  try {
    await file.writeFile(text);
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temp, path);
  await syncDirectory(dirname(path));
}

async function readJournal(root: string): Promise<Journal | undefined> {
  const path = join(root, journalName);
  if (!(await entryAt(path))) {
    return;
  }
  await checked(path, "file");
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  if (
    !Value.Check(journalSchema, raw) ||
    (raw.action === "reset") !== (raw.attemptRoot !== undefined)
  ) {
    throw new CourseRemovalError("course-layout");
  }
  const paths = new Map(raw.entries.map((entry) => [entry.path, entry.kind]));
  if (
    paths.size !== raw.entries.length ||
    !raw.entries.every(
      (entry) =>
        kindFor(entry.path) === entry.kind &&
        (!entry.path.includes("/") ||
          paths.get(entry.path.split("/")[0] ?? "") === "directory")
    )
  ) {
    throw new CourseRemovalError("course-layout");
  }
  return raw;
}

function sameEntry(original: Entry | undefined, current: Entry): boolean {
  // An ordered cleanup changes directory metadata, but never a surviving file.
  return (
    original?.id === current.id &&
    (current.kind === "directory" || original.stamp === current.stamp)
  );
}

async function removeEntry(
  directory: string,
  device: bigint,
  owner: string,
  entry: Entry,
  observed: ReadonlyMap<string, Entry>
): Promise<void> {
  const path = join(directory, entry.path);
  const parent = dirname(path);
  const [head] = entry.path.split("/");
  const parentId = parent === directory ? owner : observed.get(head ?? "")?.id;
  if (
    diskId(await checked(directory, "directory", device)) !== owner ||
    diskId(await checked(parent, "directory", device)) !== parentId
  ) {
    throw new CourseRemovalError("course-layout");
  }
  const current = await checked(path, entry.kind, device);
  if (
    !sameEntry(entry, {
      ...entry,
      id: diskId(current),
      stamp: diskStamp(current),
    })
  ) {
    throw new CourseRemovalError("course-layout");
  }
  await (entry.kind === "directory" ? rmdir(path) : unlink(path));
  await syncDirectory(parent);
}

async function cleanup(
  directory: string,
  device: bigint,
  journal: Journal,
  fault?: CourseRemovalFault
): Promise<void> {
  // Missing planned entries are expected on restart. Verify the whole remaining
  // set first, then unlink only exact matches, children before parents.
  const included = journal.action === "reset" ? isProgressPath : undefined;
  const expected = new Map(journal.entries.map((entry) => [entry.path, entry]));
  const remaining = await scan(directory, device, "", included);
  if (!remaining.every((entry) => sameEntry(expected.get(entry.path), entry))) {
    throw new CourseRemovalError("course-layout");
  }
  const observed = new Map(remaining.map((entry) => [entry.path, entry]));
  for (const entry of remaining.reverse()) {
    // biome-ignore lint/performance/noAwaitInLoops: Stabilize each unlink before visiting the parent or observing a crash cut.
    await removeEntry(directory, device, journal.owner, entry, observed);
    await fault?.("cleanup");
  }
}

async function finishReset(
  root: string,
  path: string,
  device: bigint,
  journal: Journal,
  fault?: CourseRemovalFault
): Promise<void> {
  const owner = await checked(path, "directory", device);
  const generation = await generationAt(root, path, journal.course, device);
  const anchor = await attemptRootAt(root, device);
  const rotated = generation?.epoch === journal.id && !generation.allowLegacy;
  if (
    diskId(owner) !== journal.owner ||
    !anchor ||
    anchor !== journal.attemptRoot ||
    (!rotated && generation?.epoch !== journal.epoch)
  ) {
    throw new CourseRemovalError("course-layout");
  }
  await cleanup(path, device, journal, fault);
  if (!rotated) {
    await saveGeneration(path, "reset", anchor, journal.course, journal.id);
  }
  await syncDirectory(path);
  await fault?.("epoch");
}

async function finishDelete(
  parent: string,
  device: bigint,
  journal: Journal,
  fresh: boolean,
  fault?: CourseRemovalFault
): Promise<void> {
  const quarantine = join(parent, `.removed-${journal.id}`);
  if (fresh) {
    const course = join(parent, journal.course);
    if (
      (await entryAt(quarantine)) ||
      diskId(await checked(course, "directory", device)) !== journal.owner
    ) {
      throw new CourseRemovalError("course-layout");
    }
    // Same-parent rename is the Delete commit. A recovery never renames a live slug.
    await rename(course, quarantine);
    await syncDirectory(parent);
    await fault?.("quarantined");
  }
  if (await entryAt(quarantine)) {
    if (
      diskId(await checked(quarantine, "directory", device)) !== journal.owner
    ) {
      throw new CourseRemovalError("course-layout");
    }
    // This also stabilizes a rename that returned before a crash at its dir sync.
    await syncDirectory(parent);
    await cleanup(quarantine, device, journal, fault);
    await rmdir(quarantine);
  }
  await syncDirectory(parent);
}

async function finish(
  root: string,
  journal: Journal,
  fresh: boolean,
  fault?: CourseRemovalFault
): Promise<void> {
  const base = await checked(root, "directory");
  const parent = join(root, "courses");
  if (
    diskId(base) !== journal.root ||
    diskId(await checked(parent, "directory", base.dev)) !== journal.parent
  ) {
    throw new CourseRemovalError("course-layout");
  }
  if (journal.action === "reset") {
    await finishReset(
      root,
      join(parent, journal.course),
      base.dev,
      journal,
      fault
    );
  } else {
    await finishDelete(parent, base.dev, journal, fresh, fault);
  }
  await unlink(join(root, journalName));
  await syncDirectory(root);
  await fault?.("complete");
}

/** Caller holds the store lease/lane AND the official builder lock from preflight through completion. */
export async function commitCourseRemoval(
  root: string,
  plan: CourseRemovalPlan,
  attemptRoot: string | undefined,
  fault?: CourseRemovalFault
): Promise<void> {
  if (await hasCourseRemoval(root)) {
    throw new CourseRemovalError("course-recovery");
  }
  const journal: Journal = {
    ...plan,
    ...(attemptRoot === undefined ? {} : { attemptRoot }),
    id: randomUUID(),
  };
  // After this durable intent Reset rolls forward, even if the caller never sees success.
  await replace(join(root, journalName), `${JSON.stringify(journal)}\n`);
  await fault?.("intent");
  await finish(root, journal, true, fault);
}

export async function recoverCourseRemoval(root: string): Promise<void> {
  const journal = await readJournal(root);
  if (journal) {
    await syncDirectory(root);
    await finish(root, journal, false);
  }
}
