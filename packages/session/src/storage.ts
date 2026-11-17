import { realpath } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import type { EmbeddingEngine } from "@learning-harness/pdf-search";
import {
  deniedCheck,
  type FolderSource,
  memoryFolders,
  type SourceAccess,
} from "@learning-harness/sources";
import { defaultAppPaths } from "@learning-harness/storage";
import { courseRecordDenial } from "./course.ts";
import type { PdfModelBackend } from "./pdf-model.ts";

/** Storage options shared with Sessions.start; no separate configuration surface. */
export interface SessionStorageOptions {
  readonly debugCaptureDirectory?: string;
  /** The admitted learning folder (course archive and saved lessons). It holds answer keys
   * and is not learner material, so the tutor's file tools refuse it even inside an allowed
   * folder. Admission is the caller's; absent means no learning folder to protect. */
  readonly learningDirectory?: string;
  /** Explicit trusted paths; offline seams never originate from tutor/native requests. */
  readonly pdf?: {
    readonly storeDirectory: string;
    readonly modelDirectory: string;
    readonly model?: PdfModelBackend;
    readonly embedding?: EmbeddingEngine;
  };
  /** The saved allowed-folder list and app-private locations (credential store, settings).
   * Absent: an unsaved, initially empty list, so the tutor's file tools exist but read nothing. */
  readonly sources?: {
    readonly folders: FolderSource;
    readonly protectedRoots: readonly string[];
  };
}

/** Resolve existing ancestors too, so a symlink cannot put private captures in the course. */
async function physicalPath(path: string): Promise<string> {
  const absolute = resolve(path);
  try {
    return await realpath(absolute);
  } catch (error) {
    if (
      !(error instanceof Error && "code" in error && error.code === "ENOENT")
    ) {
      return absolute;
    }
    const parent = dirname(absolute);
    return parent === absolute
      ? absolute
      : join(await physicalPath(parent), relative(parent, absolute));
  }
}

/** Admit startup paths and compose source protection for the canonical course, including the
 * caller's admitted learning folder. Resolves paths only: no directory creation, record-store
 * lease or PDF resource ownership. Source tools and PDF resources retain their fresh per-call
 * policy checks. */
export async function sessionStorage(
  labs: string,
  options: SessionStorageOptions,
  home: string
) {
  const captureDirectory = options.debugCaptureDirectory
    ? await physicalPath(options.debugCaptureDirectory)
    : undefined;
  if (captureDirectory) {
    const fromCourse = relative(labs, captureDirectory);
    if (
      fromCourse === "" ||
      !(fromCourse === ".." || fromCourse.startsWith(`..${sep}`))
    ) {
      throw new Error(
        "Debug capture directory must be outside the course directory."
      );
    }
  }
  const learningDirectory = options.learningDirectory
    ? resolve(options.learningDirectory)
    : undefined;
  const defaults = defaultAppPaths(home);
  const storeDirectory = resolve(
    options.pdf?.storeDirectory ?? defaults.pdfStoreDirectory
  );
  const modelDirectory = resolve(
    options.pdf?.modelDirectory ?? defaults.pdfModelDirectory
  );
  const privatePaths = await Promise.all(
    [storeDirectory, modelDirectory].map(async (path) => ({
      path,
      physical: await physicalPath(path),
    }))
  );
  const reserved = {
    home,
    protectedRoots: [join(home, ".pi", "agent"), join(home, ".agents")],
  };
  const deniedDirectory = deniedCheck(reserved);
  for (const { path, physical } of privatePaths) {
    const inside = (root: string, child: string) => {
      const rel = relative(root, child);
      return (
        rel === "" ||
        !(rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep))
      );
    };
    if (
      [path, physical].some(
        (candidate) => inside(labs, candidate) || inside(candidate, labs)
      ) ||
      deniedDirectory(path) ||
      deniedDirectory(physical)
    ) {
      throw new Error(
        "PDF private directories must be outside the course and credential/agent locations."
      );
    }
  }
  const sources: SourceAccess = {
    folders: options.sources?.folders ?? memoryFolders(),
    protection: {
      denied: courseRecordDenial(labs),
      home,
      protectedRoots: [
        ...(options.sources?.protectedRoots ?? []),
        ...(learningDirectory ? [learningDirectory] : []),
        defaults.debugCaptureDirectory,
        ...(captureDirectory ? [captureDirectory] : []),
        storeDirectory,
        modelDirectory,
      ],
    },
  };
  return { captureDirectory, modelDirectory, sources, storeDirectory };
}
