import { readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

/**
 * Path checks for learner-source reads, copied from LearnHarness 713377f
 * `src/agent/tools/fs-shared.ts` and `src/agent/tools/file-access.ts` with one change:
 * access is always restricted to the learner's allowed folders (spec §11). These are path
 * checks, not a sandbox, and give no protection against a hostile concurrent OS user.
 */

/** Home-relative locations never read or walked: credential stores, keys, other agents'
 * transcripts and settings, browser profiles. Upstream's list, verbatim. */
const SENSITIVE_HOME_PATHS = [
  ".claude",
  ".codex",
  ".cursor",
  ".gemini",
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".config/gcloud",
  ".kube",
  ".docker",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  "Library/Keychains",
  "Library/Cookies",
  "Library/Safari",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/BraveSoftware",
  "Library/Application Support/Microsoft Edge",
  "Library/Application Support/Firefox",
  ".mozilla",
  ".config/google-chrome",
  ".config/chromium",
  ".config/BraveSoftware",
  ".config/microsoft-edge",
];

/** Templates are deliberately included: their names do not guarantee safe contents. */
const ENV_FILE = /^\.env(?:\..*)?$/iu;

/** Segment-aware containment; ignoreCase only for the fixed denylist, never allowed folders. */
export function isWithin(
  absolute: string,
  root: string,
  ignoreCase = false
): boolean {
  let child = resolve(absolute);
  let parent = resolve(root);
  if (ignoreCase) {
    child = child.toLowerCase();
    parent = parent.toLowerCase();
  }
  const rel = relative(parent, child);
  return (
    rel === "" ||
    !(rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep))
  );
}

/** Canonical path, including missing descendants. Loops and permission errors throw rather
 * than turning a source into an unchecked lexical path. */
export function realSourcePath(absolute: string): string {
  try {
    return realpathSync.native(absolute);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code !== "ENOENT" && code !== "ENOTDIR") {
      throw error;
    }
    const parent = dirname(absolute);
    return parent === absolute
      ? absolute
      : join(realSourcePath(parent), basename(absolute));
  }
}

export function requireProtectedDirectory(
  directory: string,
  protection: Protection,
  name = "PDF storeDirectory"
): void {
  // A predicate denying the directory (e.g. basename-only .env) says nothing
  // about descendants. Only explicit roots establish subtree protection.
  // Match deniedCheck's named/canonical roots, including missing descendants,
  // without treating arbitrary denied predicates or home denials as store roots.
  const roots = protection.protectedRoots.flatMap((root) => [
    resolve(root),
    realSourcePath(resolve(root)),
  ]);
  if (
    ![directory, realSourcePath(directory)].every((path) =>
      roots.some((root) => isWithin(path, root))
    )
  ) {
    throw new Error(
      `${name} must be a protected location under the source-access policy`
    );
  }
}

function protectedRealPath(absolute: string): string {
  try {
    return realSourcePath(absolute);
  } catch {
    return absolute;
  }
}

/** Expand the actual spellings of each protected home location, segment by segment, so named
 * and canonical denials agree on case-sensitive volumes. Lists only parent directories. */
export function sensitiveHomeLocations(
  home: string,
  readDirectory: (directory: string) => readonly string[] = (directory) =>
    readdirSync(directory)
): string[] {
  const listings = new Map<string, readonly string[]>();
  const entries = (directory: string): readonly string[] => {
    let listing = listings.get(directory);
    if (!listing) {
      try {
        listing = readDirectory(directory);
      } catch {
        listing = [];
      }
      listings.set(directory, listing);
    }
    return listing;
  };
  return SENSITIVE_HOME_PATHS.flatMap((location) => {
    let candidates = [home];
    for (const segment of location.split("/")) {
      candidates = candidates.flatMap((parent) => {
        const variants = entries(parent).filter(
          (entry) => entry.toLowerCase() === segment.toLowerCase()
        );
        return (variants.length > 0 ? variants : [segment]).map((name) =>
          join(parent, name)
        );
      });
    }
    return candidates;
  });
}

/** Where reads are refused even inside an allowed folder. `protectedRoots` are the app's own
 * private locations (credential store, settings) and course session records. */
export interface Protection {
  /** Further canonical locations to refuse, such as course session records. */
  readonly denied?: (absolute: string) => boolean;
  readonly home: string;
  readonly protectedRoots: readonly string[];
}

/** String-only check, usable with synthetic locations. */
export function isSensitivePath(
  absolute: string,
  protection: Protection
): boolean {
  const file = resolve(absolute);
  return (
    ENV_FILE.test(basename(file)) ||
    SENSITIVE_HOME_PATHS.some((path) =>
      isWithin(file, join(protection.home, path), true)
    ) ||
    protection.protectedRoots.some((root) => isWithin(file, root)) ||
    protection.denied?.(file) === true
  );
}

/** One snapshot per resolution or walk: named and canonical protected locations. */
export function deniedCheck(protection: Protection): (path: string) => boolean {
  const homeRoots = sensitiveHomeLocations(protection.home).map(
    protectedRealPath
  );
  const roots = protection.protectedRoots.map(protectedRealPath);
  return (absolute) =>
    isSensitivePath(absolute, protection) ||
    homeRoots.some((root) => isWithin(absolute, root, true)) ||
    roots.some((root) => isWithin(absolute, root));
}

export class SourceAccessError extends Error {}

export function protectedLocation(absolute: string): SourceAccessError {
  return new SourceAccessError(
    `Access denied: ${absolute} is a protected location. Learner file tools cannot open it. ` +
      "Do not paste credentials or private transcripts into chat. Use another source or a manually reviewed, non-sensitive excerpt."
  );
}

/** Check the named path, then its canonical path; return the canonical path for IO. */
export function checkedSourcePath(
  absolute: string,
  denied: (path: string) => boolean
): string {
  if (denied(absolute)) {
    throw protectedLocation(absolute);
  }
  const real = realSourcePath(absolute);
  if (denied(real)) {
    throw protectedLocation(absolute);
  }
  return real;
}

/** Relative or absent paths are home-relative; a leading ~ expands, ~user stays literal. */
export function expandPath(path: string, home: string): string {
  if (path === "~" || path.startsWith("~/")) {
    return join(home, path.slice(1));
  }
  return resolve(home, path);
}
