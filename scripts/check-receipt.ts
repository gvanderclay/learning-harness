/**
 * Success-only, worktree-local receipt for the full gate. This is not a build cache:
 * unknown inputs run the gate but cannot earn a receipt. See docs/decisions.md §48.
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { explanatoryDocs } from "./check-docs.ts";

const execute = promisify(execFile);
const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const maxDifferences = 20;
const hashPattern = /^[a-f0-9]{64}$/u;
/** A waiting check looks again this often. */
const turnWaitMs = 2000;
/** Longer than any check takes; covers a dead holder whose process id was given to another program. */
const turnMaxAgeMs = 2 * 60 * 60 * 1000;
/** A turn file this young may be between its creation and its first write. */
const turnSettleMs = 10_000;

type Entries = Record<string, string>;
interface Snapshot {
  readonly digest: string;
  readonly documents: Entries;
  readonly files: Entries;
  readonly tools: Entries;
}
interface Receipt {
  readonly command: readonly string[];
  readonly finished: string;
  readonly generation: string;
  readonly head: string;
  readonly log: string | null;
  readonly root: string;
  readonly snapshot: Snapshot;
  readonly started: string;
  readonly version: 1;
}
export interface CheckOptions {
  readonly cwd: string;
  readonly force?: boolean;
  /** Test seam: production always runs the unchanged full just recipe. */
  readonly stages?: () => Promise<number>;
  readonly status?: boolean;
  /** Test seam: production always probes the installed tools. */
  readonly versions?: () => Promise<Entries>;
  /** Test seam: how long a check waits before looking again for its turn. */
  readonly waitMs?: number;
}
interface Holder {
  readonly pid: number;
  readonly root: string;
  readonly started: string;
  readonly token: string;
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function receiptPath(cwd: string): string {
  const directory = git(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--git-dir",
  ]).trim();
  return path.join(directory, "learning-harness", "check-receipt.json");
}

function sha(bytes: string | Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function digest(files: Entries, tools: Entries): string {
  return sha(JSON.stringify({ files, tools }));
}

/** The entire version output includes Swift's target and Xcode's build identifier. */
async function toolVersions(cwd: string): Promise<Entries> {
  const commands = [
    ["node", "--version"],
    ["pnpm", "--version"],
    ["swift", "--version"],
    ["xcodebuild", "-version"],
    ["mise", "--version"],
    ["just", "--version"],
    ["swiftformat", "--version"],
    ["xcodegen", "--version"],
  ];
  const versions = await Promise.all(
    commands.map(async ([program, ...args]) => {
      if (program === undefined) {
        throw new Error("Missing tool command");
      }
      const { stdout, stderr } = await execute(program, args, {
        cwd,
        timeout: 10_000,
      });
      return [
        program,
        JSON.stringify({ stderr: stderr.trim(), stdout: stdout.trim() }),
      ] as const;
    })
  );
  return Object.fromEntries(versions);
}

function inside(root: string, target: string): void {
  const relative = path.relative(root, target);
  if (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error("External symlink input");
  }
}

/** Follow internal links too: API/openapi.json is a link to the checked contract. */
function fileHash(
  root: string,
  file: string,
  ancestors: readonly string[] = []
): string {
  inside(root, file);
  const info = lstatSync(file);
  if (info.isSymbolicLink()) {
    const target = realpathSync(file);
    inside(root, target);
    if (ancestors.includes(target)) {
      throw new Error("Cyclic symlink input");
    }
    return sha(
      JSON.stringify([
        "link",
        readlinkSync(file),
        fileHash(root, target, [...ancestors, target]),
      ])
    );
  }
  if (info.isDirectory()) {
    // Only reached through a symlink; include all of its contents, even ignored ones.
    return sha(
      JSON.stringify(
        readdirSync(file)
          .sort()
          .map((name) => [
            name,
            fileHash(root, path.join(file, name), ancestors),
          ])
      )
    );
  }
  if (!info.isFile()) {
    throw new Error("Unsupported input kind");
  }
  return sha(
    Buffer.concat([Buffer.from(`file:${info.mode}:`), readFileSync(file)])
  );
}

async function snapshot(
  cwd: string,
  versions: () => Promise<Entries>
): Promise<Snapshot> {
  const names = git(cwd, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  // Git filenames are bytes; invalid UTF-8 must not alias a different filename.
  if (names.includes("\uFFFD")) {
    throw new Error("Unsupported filename encoding");
  }
  if (git(cwd, ["ls-files", "--unmerged", "-z"]).length > 0) {
    throw new Error("Unmerged index");
  }
  const files: Entries = Object.create(null);
  const documents: Entries = Object.create(null);
  const root = realpathSync(cwd);
  for (const name of [...new Set(names.split("\0").filter(Boolean))].sort()) {
    const full = path.join(root, name);
    let info: ReturnType<typeof lstatSync>;
    try {
      info = lstatSync(full);
    } catch (error) {
      if (
        !(error instanceof Error && "code" in error && error.code === "ENOENT")
      ) {
        throw new Error(`Cannot classify input ${JSON.stringify(name)}`, {
          cause: error,
        });
      }
      // A deleted tracked path is an input state, not an omitted input.
      (explanatoryDocs.has(name) ? documents : files)[name] = "missing";
      continue;
    }
    // Gitlinks/submodules and directory replacements are not ordinary file inputs.
    if (info.isDirectory()) {
      throw new Error(`Cannot classify input ${JSON.stringify(name)}`);
    }
    inside(root, realpathSync(full));
    const value = fileHash(root, full);
    (explanatoryDocs.has(name) && info.isFile() ? documents : files)[name] =
      value;
  }
  const tools = await versions();
  return { digest: digest(files, tools), documents, files, tools };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function entries(value: unknown): value is Entries {
  return (
    record(value) &&
    Object.values(value).every((item) => typeof item === "string")
  );
}

function readReceipt(file: string, root: string): Receipt | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (
      !(
        record(data) &&
        data.version === 1 &&
        data.root === root &&
        typeof data.generation === "string" &&
        data.generation === readFileSync(`${file}.run`, "utf8") &&
        typeof data.head === "string" &&
        typeof data.started === "string" &&
        typeof data.finished === "string" &&
        Number.isFinite(Date.parse(data.finished)) &&
        Array.isArray(data.command) &&
        data.command.length === 2 &&
        data.command[0] === "just" &&
        data.command[1] === "_check" &&
        (data.log === null || typeof data.log === "string") &&
        record(data.snapshot) &&
        entries(data.snapshot.files) &&
        entries(data.snapshot.documents) &&
        entries(data.snapshot.tools) &&
        typeof data.snapshot.digest === "string" &&
        hashPattern.test(data.snapshot.digest) &&
        data.snapshot.digest ===
          digest(data.snapshot.files, data.snapshot.tools)
      )
    ) {
      return undefined;
    }
    // All fields are checked above, including the digest over the saved maps.
    return data as unknown as Receipt;
  } catch {
    return undefined;
  }
}

function differences(before: Entries, after: Entries): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => before[name] !== after[name])
    .sort();
}

function covered(receipt: Receipt, current: Snapshot): void {
  const docs = differences(receipt.snapshot.documents, current.documents);
  console.log(
    `check: covered by ${receipt.finished} (HEAD ${receipt.head}); skipping stages${docs.length === 0 ? "" : `; not covered by tests: ${docs.map((name) => JSON.stringify(name)).join(", ")}`}`
  );
}

async function stages(cwd: string, log: string): Promise<number> {
  const descriptor = openSync(log, "wx", 0o600);
  return await new Promise<number>((resolve, reject) => {
    // A separate group lets a signal to this wrapper stop the stage and its descendants,
    // not just just itself (Node child_process.d.ts, subprocess.kill and options.detached).
    const child = spawn("just", ["_check"], {
      cwd,
      detached: true,
      stdio: ["inherit", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk: Buffer) => {
      writeSync(descriptor, chunk);
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      writeSync(descriptor, chunk);
      process.stderr.write(chunk);
    });
    const forward = (signal: NodeJS.Signals): void => {
      if (child.pid !== undefined) {
        try {
          process.kill(-child.pid, signal);
        } catch {
          // The group already exited; cancellation still prevents a receipt.
        }
      }
    };
    for (const signal of signals) {
      process.on(signal, forward);
    }
    const cleanup = (): void => {
      for (const signal of signals) {
        process.off(signal, forward);
      }
    };
    child.once("error", (error) => {
      cleanup();
      reject(error);
    });
    child.once("close", (code) => {
      cleanup();
      resolve(code ?? 1);
    });
  }).finally(() => closeSync(descriptor));
}

function uncovered(
  receipt: Receipt | undefined,
  before: Snapshot | undefined
): void {
  console.log("check: not covered; full gate required");
  if (receipt !== undefined && before !== undefined) {
    const changed = differences(receipt.snapshot.files, before.files);
    for (const name of changed.slice(0, maxDifferences)) {
      console.log(`  ${JSON.stringify(name)}`);
    }
    if (changed.length > maxDifferences) {
      console.log(`  … ${changed.length - maxDifferences} more paths`);
    }
    for (const tool of differences(receipt.snapshot.tools, before.tools)) {
      console.log(`  tool: ${tool}`);
    }
  } else if (receipt === undefined) {
    console.log("  no usable success receipt");
  }
}

/** Shared by every worktree of the repository, unlike the receipt. */
function turnPath(cwd: string): string {
  const common = git(cwd, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]).trim();
  return path.join(common, "learning-harness", "check.lock");
}

function readHolder(file: string): Holder | undefined {
  try {
    const data: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (
      record(data) &&
      typeof data.pid === "number" &&
      Number.isInteger(data.pid) &&
      typeof data.root === "string" &&
      typeof data.started === "string" &&
      typeof data.token === "string"
    ) {
      return data as unknown as Holder;
    }
  } catch {
    // Missing, half-written or foreign content: the caller decides by the file's age.
  }
  return undefined;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM means the process exists and belongs to someone else.
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/** True when no running gate can still own this turn file. */
function abandoned(file: string): boolean {
  const holder = readHolder(file);
  if (holder === undefined) {
    try {
      return Date.now() - statSync(file).mtimeMs > turnSettleMs;
    } catch {
      return true;
    }
  }
  const age = Date.now() - Date.parse(holder.started);
  return !(alive(holder.pid) && age < turnMaxAgeMs);
}

/**
 * One gate at a time for every worktree of this repository, so checks started by several
 * agents queue instead of sharing the cores (docs/decisions.md §56). This limits load and
 * guards no data: two checks that find an abandoned turn file at the same moment both start.
 */
async function gateTurn(
  cwd: string,
  waitMs: number
): Promise<{ readonly release: () => void; readonly waited: boolean }> {
  const file = turnPath(cwd);
  mkdirSync(path.dirname(file), { recursive: true });
  const token = randomUUID();
  let waited = false;
  while (!takeTurn(file, cwd, token)) {
    if (abandoned(file)) {
      rmSync(file, { force: true });
      continue;
    }
    if (!waited) {
      console.log(
        `check: waiting for the check running in ${readHolder(file)?.root ?? "another worktree"}; one runs at a time`
      );
      waited = true;
    }
    // biome-ignore lint/performance/noAwaitInLoops: Each look must follow the previous wait.
    await sleep(waitMs);
  }
  return {
    release: () => {
      if (readHolder(file)?.token === token) {
        rmSync(file, { force: true });
      }
    },
    waited,
  };
}

/** Creates the turn file; false when another check already holds it. */
function takeTurn(file: string, cwd: string, token: string): boolean {
  try {
    writeFileSync(
      file,
      JSON.stringify({
        pid: process.pid,
        root: cwd,
        started: new Date().toISOString(),
        token,
      } satisfies Holder),
      { flag: "wx" }
    );
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return false;
    }
    throw error;
  }
}

export async function check(options: CheckOptions): Promise<number> {
  const cwd = realpathSync(options.cwd);
  const file = receiptPath(cwd);
  if (options.force && !options.status) {
    rmSync(file, { force: true });
  }
  const versions = options.versions ?? (() => toolVersions(cwd));
  let before: Snapshot | undefined;
  try {
    before = await snapshot(cwd, versions);
  } catch (error) {
    console.error(
      "check: cannot fingerprint inputs; full gate required:",
      error instanceof Error ? error.message : "unknown state"
    );
  }
  const receipt = readReceipt(file, cwd);
  if (
    !options.force &&
    receipt !== undefined &&
    before?.digest === receipt.snapshot.digest
  ) {
    covered(receipt, before);
    return 0;
  }
  if (options.status) {
    uncovered(receipt, before);
    return 1;
  }

  const turn = await gateTurn(cwd, options.waitMs ?? turnWaitMs);
  try {
    if (turn.waited) {
      // The inputs may have changed during the wait; the receipt must describe what ran.
      before = await snapshot(cwd, versions).catch(() => undefined);
    }
    return await runGate(options, cwd, file, versions, before);
  } finally {
    turn.release();
  }
}

async function runGate(
  options: CheckOptions,
  cwd: string,
  file: string,
  versions: () => Promise<Entries>,
  before: Snapshot | undefined
): Promise<number> {
  // A run invalidates prior success before starting any stage. A generation token prevents
  // an older concurrent invocation from publishing success over a newer failed invocation.
  mkdirSync(path.dirname(file), { recursive: true });
  rmSync(file, { force: true });
  const generation = `${file}.run`;
  const token = randomUUID();
  writeFileSync(generation, token);
  const started = new Date().toISOString();
  const log =
    options.stages === undefined
      ? path.join(path.dirname(file), `check-${token}.log`)
      : null;
  const head = git(cwd, ["rev-parse", "HEAD"]).trim();
  let cancelled = false;
  const cancel = (): void => {
    cancelled = true;
  };
  for (const signal of signals) {
    process.on(signal, cancel);
  }
  try {
    const code = await (options.stages ?? (() => stages(cwd, log ?? "")))();
    if (code !== 0 || cancelled) {
      return code || 1;
    }
    const after = await snapshot(cwd, versions).catch(() => undefined);
    if (
      before === undefined ||
      after?.digest !== before.digest ||
      cancelled ||
      readFileSync(generation, "utf8") !== token
    ) {
      console.error(
        "check: stages passed, but inputs changed or could not be fingerprinted; no receipt written"
      );
      return 1;
    }
    const success: Receipt = {
      command: ["just", "_check"],
      finished: new Date().toISOString(),
      generation: token,
      head,
      log,
      root: cwd,
      snapshot: before,
      started,
      version: 1,
    };
    const temporary = `${file}.${token}.tmp`;
    try {
      writeFileSync(temporary, `${JSON.stringify(success, null, 2)}\n`, {
        flag: "wx",
      });
      renameSync(temporary, file);
    } finally {
      rmSync(temporary, { force: true });
    }
    console.log(`check: passed; receipt written ${file}`);
    return 0;
  } finally {
    for (const signal of signals) {
      process.off(signal, cancel);
    }
  }
}

if (import.meta.main) {
  const [, , argument] = process.argv;
  if (
    process.argv.length > 3 ||
    (argument !== undefined && argument !== "force" && argument !== "status")
  ) {
    console.error("usage: node scripts/check-receipt.ts [force|status]");
    process.exitCode = 2;
  } else {
    process.exitCode = await check({
      cwd: process.cwd(),
      force: argument === "force",
      status: argument === "status",
    });
  }
}
