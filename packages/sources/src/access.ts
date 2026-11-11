import { randomUUID } from "node:crypto";
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import {
  checkedSourcePath,
  deniedCheck,
  expandPath,
  isWithin,
  type Protection,
  realSourcePath,
  SourceAccessError,
} from "./paths.ts";

const CONFIG_ERROR =
  "File-access configuration cannot be read reliably. Learner-file access is blocked. Ask the learner to repair Allowed folders in Settings.";

export type FoldersResult =
  | { readonly ok: true; readonly folders: readonly string[] }
  | { readonly ok: false; readonly error: string };

/** The strict parser, shared by reads and writes, as in LearnHarness `core/file-access.ts`:
 * malformed policy must never become a default value. Folders are absolute paths. */
export function parseFolders(raw: unknown): FoldersResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { error: "Allowed folders must be an object", ok: false };
  }
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some((key) => key !== "folders")) {
    return { error: "Allowed folders contain unsupported fields", ok: false };
  }
  if (!Array.isArray(value.folders)) {
    return { error: "Allowed folders must be an array", ok: false };
  }
  const folders: string[] = [];
  for (const entry of value.folders as unknown[]) {
    if (
      typeof entry !== "string" ||
      !isAbsolute(entry) ||
      entry.includes("\0")
    ) {
      return {
        error: "Allowed folders must be absolute paths without NUL characters",
        ok: false,
      };
    }
    const folder = resolve(entry);
    if (!folders.includes(folder)) {
      folders.push(folder);
    }
  }
  return { folders, ok: true };
}

/** The learner's app-wide allowed folders. Always restricted: none means no access. */
export interface FolderSource {
  read: () => Promise<FoldersResult>;
  /** Replaces the whole list; an invalid list is refused and nothing changes. */
  write: (raw: unknown) => Promise<FoldersResult>;
}

/** A JSON file written by atomic rename. A missing file means no folders; an unreadable or
 * malformed file blocks access until a valid list replaces it. */
export class FolderFile implements FolderSource {
  readonly path: string;
  #writing: Promise<unknown> = Promise.resolve();

  constructor(path: string) {
    this.path = path;
  }

  async read(): Promise<FoldersResult> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { folders: [], ok: true };
      }
      return { error: CONFIG_ERROR, ok: false };
    }
    try {
      const parsed = parseFolders(JSON.parse(raw));
      return parsed.ok ? parsed : { error: CONFIG_ERROR, ok: false };
    } catch {
      return { error: CONFIG_ERROR, ok: false };
    }
  }

  /** Replaces the whole list. Rejects an invalid list without touching the file. */
  write(raw: unknown): Promise<FoldersResult> {
    const parsed = parseFolders(raw);
    if (!parsed.ok) {
      return Promise.resolve(parsed);
    }
    const next = this.#writing.then(async () => {
      await mkdir(dirname(this.path), { recursive: true });
      const temp = `${this.path}.${randomUUID()}.tmp`;
      const handle = await open(temp, "wx", 0o600);
      try {
        try {
          await handle.writeFile(
            `${JSON.stringify({ folders: parsed.folders }, null, 2)}\n`
          );
        } finally {
          await handle.close();
        }
        await rename(temp, this.path);
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
      return parsed;
    });
    this.#writing = next.catch(() => undefined);
    return next;
  }
}

/** An unsaved list, for tests and the faux app. It starts empty: no access. */
export function memoryFolders(): FolderSource {
  let folders: readonly string[] = [];
  return {
    read: () => Promise.resolve({ folders, ok: true }),
    write: (raw) => {
      const parsed = parseFolders(raw);
      if (parsed.ok) {
        ({ folders } = parsed);
      }
      return Promise.resolve(parsed);
    },
  };
}

/** One snapshot per tool call, shared by every root of a multi-root search. */
export interface Policy {
  readonly denied: (path: string) => boolean;
  readonly folders: readonly string[];
  readonly home: string;
  readonly notices: readonly string[];
}

export type FolderStatus = "available" | "unavailable" | "protected";

/** Each configured folder's state, for the settings UI and the policy. Unavailable folders
 * never fall back to home; protected ones cannot be overridden by allowing them. */
export function folderStatus(
  folder: string,
  denied: (path: string) => boolean
): FolderStatus {
  let real: string;
  try {
    real = realpathSync.native(folder);
    if (!statSync(real).isDirectory()) {
      return "unavailable";
    }
    accessSync(real, constants.R_OK);
    accessSync(real, constants.X_OK);
  } catch {
    return "unavailable";
  }
  return denied(folder) || denied(real) ? "protected" : "available";
}

export async function snapshot(
  source: FolderSource,
  protection: Protection
): Promise<Policy> {
  const result = await source.read();
  if (!result.ok) {
    throw new SourceAccessError(result.error);
  }
  const denied = deniedCheck(protection);
  let folders: string[] = [];
  let unavailable = 0;
  let refused = 0;
  for (const folder of result.folders) {
    const status = folderStatus(folder, denied);
    if (status === "unavailable") {
      unavailable += 1;
      continue;
    }
    if (status === "protected") {
      refused += 1;
      continue;
    }
    const real = realSourcePath(folder);
    if (folders.some((root) => isWithin(real, root))) {
      continue;
    }
    // A newly allowed parent replaces any already-kept descendant.
    folders = [...folders.filter((root) => !isWithin(root, real)), real];
  }
  const notices: string[] = [];
  if (unavailable > 0) {
    notices.push(
      `Skipped ${unavailable} unavailable allowed folder(s). The learner can check Allowed folders in Settings`
    );
  }
  if (refused > 0) {
    notices.push(
      `Skipped ${refused} protected allowed folder(s); sensitive-location denials cannot be overridden`
    );
  }
  return { denied, folders, home: protection.home, notices };
}

export function noFolders(): SourceAccessError {
  return new SourceAccessError(
    "Access denied: no accessible allowed folders. The learner adds folders in the app's Settings (Allowed folders); until then, ask him to paste the excerpt you need."
  );
}

/** What the settings window shows: each configured folder with its state, or the reason the
 * saved list cannot be used (access stays blocked until a valid list replaces it). */
export interface FolderSettings {
  readonly folders: readonly {
    readonly path: string;
    readonly status: FolderStatus;
  }[];
  readonly problem?: string;
}

export function describeFolders(
  result: FoldersResult,
  protection: Protection
): FolderSettings {
  if (!result.ok) {
    return { folders: [], problem: result.error };
  }
  const denied = deniedCheck(protection);
  return {
    folders: result.folders.map((path) => ({
      path,
      status: folderStatus(path, denied),
    })),
  };
}

/** Accept only canonical locations inside an allowed folder; symlinks resolve first, so a
 * link cannot escape. Mandatory denials run before containment. */
export function guardedPath(path: string | undefined, policy: Policy): string {
  const real = checkedSourcePath(
    expandPath(path ?? "", policy.home),
    policy.denied
  );
  if (!policy.folders.some((folder) => isWithin(real, folder))) {
    throw new SourceAccessError(
      `Access denied: ${path ?? policy.home} is outside the allowed folders, or no allowed folders are available. ` +
        "Use ls without a path to list allowed folders, or ask the learner to add the folder in Settings."
    );
  }
  return real;
}

/** Explicit paths keep their home-relative meaning; an omitted path means every allowed folder. */
export function searchRoots(
  path: string | undefined,
  policy: Policy
): { readonly roots: readonly string[]; readonly multiRoot: boolean } {
  if (path) {
    return { multiRoot: false, roots: [guardedPath(path, policy)] };
  }
  if (policy.folders.length === 0) {
    throw noFolders();
  }
  return { multiRoot: true, roots: policy.folders };
}
