import {
  RecordAccessError,
  RecordFileError,
  RecordSaveError,
} from "@learning-harness/record";

import { SessionAccessError } from "./index.ts";

const ioErrors = new Set([
  "EACCES",
  "EPERM",
  "EIO",
  "ENOSPC",
  "EROFS",
  "EMFILE",
  "ENFILE",
  "ENOENT",
  "ENOTDIR",
  "EISDIR",
  "EBUSY",
  "EDQUOT",
]);

export function sessionAccessError(error: unknown): unknown {
  if (error instanceof RecordAccessError || error instanceof RecordFileError) {
    return new SessionAccessError(error.reason, { cause: error });
  }
  if (
    error instanceof RecordSaveError ||
    (error instanceof Error &&
      "code" in error &&
      typeof error.code === "string" &&
      ioErrors.has(error.code))
  ) {
    return new SessionAccessError("store-unavailable", { cause: error });
  }
  return error;
}
