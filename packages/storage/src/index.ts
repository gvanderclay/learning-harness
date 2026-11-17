import {
  chmod,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
} from "node:fs/promises";
import { join, resolve } from "node:path";

/** Default private locations only. Callers own overrides, admission and creation. */
export function defaultAppPaths(home: string) {
  const appSupport = join(
    home,
    "Library/Application Support/dev.learningharness.app"
  );
  return {
    credentialsFile: join(appSupport, "credentials.json"),
    debugCaptureDirectory: join(appSupport, "debug"),
    foldersFile: join(appSupport, "allowed-folders.json"),
    modelsFile: join(appSupport, "models.json"),
    pdfModelDirectory: join(appSupport, "pdf-models"),
    pdfStoreDirectory: join(appSupport, "pdf-store"),
  };
}

/** The default learning folder. Callers own overrides, admission and creation. */
export function defaultLearningDirectory(home: string): string {
  return join(home, ".learningharness");
}

/** The mark that makes a folder the app's learning folder. The name and contents are the
 * course builder's original ones, so folders it already marked stay admitted. */
export const LEARNING_MARKER = ".course-builder-root";
export const LEARNING_MARKER_CONTENT = "learning-harness course builder v1\n";

async function optionalText(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/** Admit a learning folder by the course builder's rule: the one rule both the builder and
 * the app use. A marked folder is accepted and made private; a missing or empty folder is
 * created and marked; a symlinked folder, or a non-empty folder without the mark, is refused
 * before anything in it is created or changed. Admission is not a content check. */
export async function learningRoot(root: string): Promise<void> {
  // Inspect before creating or chmod-ing anything in an owner-supplied folder.
  try {
    if ((await realpath(root)) !== resolve(root)) {
      throw new Error(`Learning folder must not contain symlinks: ${root}`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw error;
    }
    await mkdir(root, { mode: 0o700, recursive: true });
  }
  const marker = join(root, LEARNING_MARKER);
  const saved = await optionalText(marker);
  if (saved === LEARNING_MARKER_CONTENT) {
    await chmod(root, 0o700);
    return;
  }
  if ((await readdir(root)).length) {
    throw new Error(
      `Learning folder is non-empty and lacks the builder's mark: ${root}. Choose a new or empty folder.`
    );
  }
  const handle = await open(marker, "wx", 0o600);
  try {
    await handle.writeFile(LEARNING_MARKER_CONTENT);
    await handle.sync();
    await chmod(root, 0o700);
  } finally {
    await handle.close();
  }
}
