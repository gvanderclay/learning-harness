import { readlink, unlink } from "node:fs/promises";
import { CredentialFileStore, lockOwner } from "./credentials.ts";

// Run only after stopping all other backend and login processes.
export async function unlock(
  path = new CredentialFileStore().path
): Promise<string> {
  const lock = `${path}.lock`;
  let target: string;
  try {
    target = await readlink(lock);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return `No credential lock at ${lock}`;
    }
    throw error;
  }
  const { pid, alive } = lockOwner(target);
  if (alive) {
    throw new Error(
      `Credential lock ${lock} belongs to live pid ${pid}; stop the backend first`
    );
  }
  await unlink(lock);
  return `Removed credential lock ${lock} (dead pid ${pid})`;
}
