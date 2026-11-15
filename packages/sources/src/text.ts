import type { Dirent } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { join, sep } from "node:path";

/** Shared plumbing copied from LearnHarness 713377f `src/agent/tools/fs-shared.ts`. */

/** 50KB, the output ceiling for every source tool. */
export const MAX_OUTPUT_BYTES = 50 * 1024;
export const GREP_MAX_LINE_LENGTH = 500;
/** Wall-clock budget for tree walks. */
export const WALK_TIMEOUT_MS = 10_000;

/** OS litter, ASCII case-insensitive. Skipped whatever the entry kind. */
const OS_FILE_NAMES = new Set([".ds_store", "thumbs.db", "desktop.ini"]);

/** Git bookkeeping, exact basenames, skipped as a file or a directory. */
const GIT_BOOKKEEPING_NAMES = new Set([
  ".git",
  ".gitignore",
  ".gitattributes",
  ".gitmodules",
  ".gitkeep",
]);

/** Tool/cache directories pruned by discovery; a same-named ordinary file stays visible. */
const NOISY_DIRECTORY_NAMES = new Set([
  "node_modules",
  "Library",
  ".Trash",
  ".hg",
  ".svn",
  "__pycache__",
  ".cache",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".venv",
  ".next",
  ".nuxt",
  ".build",
]);

/**
 * Discovery-only noise predicate shared by path-bearing ls and the recursive find/grep
 * walk: OS litter, Git bookkeeping and cache/vendor directories. Applied before result
 * limits and before descent. Explicit paths and reads are not filtered by this; it is
 * listing hygiene, not authorization.
 */
export function isDiscoveryNoise(name: string, isDirectory: boolean): boolean {
  return (
    OS_FILE_NAMES.has(name.toLowerCase()) ||
    name.startsWith("._") ||
    GIT_BOOKKEEPING_NAMES.has(name) ||
    (isDirectory && NOISY_DIRECTORY_NAMES.has(name))
  );
}

export function formatSize(bytes: number): string {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)}KB` : `${bytes}B`;
}

/** Cap output to MAX_OUTPUT_BYTES on whole lines. */
export function capOutput(lines: readonly string[]): {
  content: string;
  truncated: boolean;
} {
  const out: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    const added = Buffer.byteLength(line, "utf8") + (out.length > 0 ? 1 : 0);
    if (bytes + added > MAX_OUTPUT_BYTES) {
      return { content: out.join("\n"), truncated: true };
    }
    bytes += added;
    out.push(line);
  }
  return { content: out.join("\n"), truncated: false };
}

/** Top-level brace alternatives: '*.{ts,tsx}' → ['*.ts', '*.tsx']. */
export function expandBraces(pattern: string): string[] {
  const start = pattern.indexOf("{");
  if (start === -1) {
    return [pattern];
  }
  const end = pattern.indexOf("}", start);
  if (end === -1) {
    return [pattern];
  }
  const before = pattern.slice(0, start);
  const after = pattern.slice(end + 1);
  return pattern
    .slice(start + 1, end)
    .split(",")
    .flatMap((alt) => expandBraces(before + alt + after));
}

/** Glob → anchored RegExp: '*' within a segment, '**' across '/', '?' one character. */
export function globToRegex(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] ?? "";
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += "[\\s\\S]*";
        i++;
        if (glob[i + 1] === "/") {
          i++;
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    }
  }
  return new RegExp(`^${re}$`, "u");
}

/** A pattern without a slash matches the basename at any depth; one with a slash matches the
 * relative path, implicitly prefixed by a double-star segment unless anchored with '/'. */
export function matchGlob(relativePath: string, pattern: string): boolean {
  const posix = relativePath.split(sep).join("/");
  const name = posix.split("/").pop() ?? posix;
  for (const alt of expandBraces(pattern)) {
    if (!alt.includes("/")) {
      if (globToRegex(alt).test(name)) {
        return true;
      }
      continue;
    }
    let effective = alt;
    if (
      !(effective.startsWith("/") || effective.startsWith("**/")) &&
      effective !== "**"
    ) {
      effective = `**/${effective}`;
    }
    if (effective.startsWith("/")) {
      effective = effective.slice(1);
    }
    if (globToRegex(effective).test(posix)) {
      return true;
    }
  }
  return false;
}

/** Depth-first walk that never enters excluded or denied directories and never follows
 * symlinks. `visit` returning true stops the walk; the deadline bounds it. */
export async function walkFiles(
  root: string,
  visit: (path: string) => boolean | Promise<boolean>,
  options: {
    readonly denied: (path: string) => boolean;
    readonly deadline: number;
    readonly signal?: AbortSignal | undefined;
  }
): Promise<{ timedOut: boolean; aborted: boolean }> {
  let timedOut = false;
  let aborted = false;
  const stop = (): boolean => {
    if (Date.now() > options.deadline) {
      timedOut = true;
      return true;
    }
    if (options.signal?.aborted) {
      aborted = true;
      return true;
    }
    return false;
  };
  const walk = async (directory: string): Promise<boolean> => {
    if (stop()) {
      return true;
    }
    let entries: Dirent[];
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return false;
    }
    for (const entry of entries) {
      if (stop()) {
        return true;
      }
      const full = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (isDiscoveryNoise(entry.name, true) || options.denied(full)) {
          continue;
        }
        if (await walk(full)) {
          return true;
        }
      } else if (entry.isFile()) {
        if (isDiscoveryNoise(entry.name, false) || options.denied(full)) {
          continue;
        }
        if (await visit(full)) {
          return true;
        }
      }
    }
    return false;
  };
  await walk(root);
  return { aborted, timedOut };
}

/** True if the first 8KB contains a NUL byte. */
export async function isBinaryFile(path: string): Promise<boolean> {
  const handle = await open(path, "r");
  try {
    const buffer = Buffer.alloc(8192);
    const { bytesRead } = await handle.read(buffer, 0, 8192, 0);
    return buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

export function truncateGrepLine(line: string): {
  text: string;
  wasTruncated: boolean;
} {
  if (line.length <= GREP_MAX_LINE_LENGTH) {
    return { text: line, wasTruncated: false };
  }
  return {
    text: `${line.slice(0, GREP_MAX_LINE_LENGTH)}… [truncated]`,
    wasTruncated: true,
  };
}

export const MAX_LINES = 2000;

export interface ReadSliceResult {
  readonly bodyEnd: number;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly text: string;
  readonly totalLines: number;
  readonly truncated: boolean;
}

/** Slice and truncate a text body with continuation notices (upstream `read.ts`). The visible
 * text is unchanged; bodyEnd marks where generated notices begin. */
export function readTextSlice(
  text: string,
  offset: number | undefined,
  limit: number | undefined
): ReadSliceResult {
  const allLines = text.split("\n");
  const total = allLines.length;
  const start = offset ? Math.max(0, offset - 1) : 0;
  if (start >= total) {
    throw new RangeError(
      `Offset ${offset} is beyond end of file (${total} lines total)`
    );
  }
  let selected = allLines.slice(
    start,
    limit === undefined ? total : start + limit
  );
  let truncatedBy: "lines" | "bytes" | null = null;
  if (selected.length > MAX_LINES) {
    selected = selected.slice(0, MAX_LINES);
    truncatedBy = "lines";
  }
  if (Buffer.byteLength(selected.join("\n"), "utf8") > MAX_OUTPUT_BYTES) {
    while (
      selected.length > 0 &&
      Buffer.byteLength(selected.join("\n"), "utf8") > MAX_OUTPUT_BYTES
    ) {
      selected.pop();
    }
    truncatedBy = "bytes";
  }
  const body = selected.join("\n");
  const lineStart = start + 1;
  const lineEnd = start + selected.length;
  if (truncatedBy === null) {
    const remaining = total - (start + selected.length);
    return {
      bodyEnd: body.length,
      lineEnd,
      lineStart,
      text:
        remaining > 0
          ? `${body}\n\n[${remaining} more lines in file. Use offset=${start + selected.length + 1} to continue.]`
          : body,
      totalLines: total,
      truncated: remaining > 0,
    };
  }
  const end = start + selected.length;
  const reason =
    truncatedBy === "lines"
      ? `${MAX_LINES} line limit`
      : `${formatSize(MAX_OUTPUT_BYTES)} limit`;
  return {
    bodyEnd: body.length,
    lineEnd: end,
    lineStart,
    text: `${body}\n\n[Showing lines ${start + 1}-${end} of ${total} (${reason}). Use offset=${end + 1} to continue.]`,
    totalLines: total,
    truncated: true,
  };
}
