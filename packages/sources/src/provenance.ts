import { createHash } from "node:crypto";
import { type FolderSource, type Policy, snapshot } from "./access.ts";
import { isWithin, type Protection, SourceAccessError } from "./paths.ts";

/** Code-generated text-read provenance (execution plan §4). The hash names the decoded text,
 * never original bytes, and the body boundaries exclude generated continuation notices. */

export interface TextSlice {
  readonly bodyEnd: number;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly text: string;
  readonly totalLines: number;
  readonly truncated: boolean;
}

export interface TextReadProvenance {
  readonly body: { readonly end: number; readonly start: number };
  readonly canonicalPath: string;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly snapshotHash: string;
  readonly totalLines: number;
  readonly truncated: boolean;
}

export function decodedTextHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function textReadProvenance(
  canonicalPath: string,
  decoded: string,
  slice: TextSlice
): TextReadProvenance {
  return {
    body: { end: slice.bodyEnd, start: 0 },
    canonicalPath,
    lineEnd: slice.lineEnd,
    lineStart: slice.lineStart,
    snapshotHash: decodedTextHash(decoded),
    totalLines: slice.totalLines,
    truncated: slice.truncated,
  };
}

export interface SourceAccessLike {
  readonly folders: FolderSource;
  readonly protection: Protection;
}

function check(policy: Policy, path: string): boolean {
  return (
    !policy.denied(path) && policy.folders.some((root) => isWithin(path, root))
  );
}

/** Current-grant check for already saved canonical identities; no re-read or re-hash. */
export async function authorizeCanonicalSources(
  access: SourceAccessLike,
  paths: readonly string[]
): Promise<
  { readonly ok: true } | { readonly ok: false; readonly reason: string }
> {
  const policy = await snapshot(access.folders, access.protection);
  const denied = paths.filter((path) => !check(policy, path));
  return denied.length === 0
    ? { ok: true }
    : {
        ok: false,
        reason: `Access denied for ${denied.slice(0, 3).join(", ")}${denied.length > 3 ? " and more" : ""}: the saved source is outside the current allowed folders or still protected. Ask the learner to restore access in Settings, or use other saved material.`,
      };
}

/** Reject a forged or stale canonical identity before a verifier request. */
export function canonicalAccessError(error: unknown): string {
  return error instanceof SourceAccessError
    ? error.message
    : "Source access could not be checked. Preparation is blocked until Allowed folders can be read.";
}
