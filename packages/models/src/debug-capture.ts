/** Private, opt-in diagnostics. Copied from LearnHarness provider-events.ts and
 * background-capture.ts (read 2026-11-08); see spec §11 for adaptations. */
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { StreamFn } from "@earendil-works/pi-agent-core";
import { defaultAppPaths } from "@learning-harness/storage";
import { payloadSections } from "./payload-shape.ts";

const CAP_BYTES = 20 * 1024 * 1024;
// Upstream's normalized field matcher, extended for credential-looking suffixes.
const PRIVATE_FIELD =
  /^(?:headers|authorization|proxyauthorization|apikey|accesstoken|refreshtoken|clientsecret|credentials|password|token|cookie|cookies|setcookie|auth|authentication|privatekey|secretkey|bearer)$|(?:apikey|token|secret|password|credentials?)$/iu;
const UNSAFE_ID = /[^a-zA-Z0-9_-]/gu;

export function debugCaptureDirectory(): string {
  return defaultAppPaths(homedir()).debugCaptureDirectory;
}

function snapshot(value: unknown): unknown {
  try {
    const json = JSON.stringify(value, (key, item: unknown) =>
      PRIVATE_FIELD.test(key.replace(/[-_]/gu, "")) ? "[redacted]" : item
    );
    return JSON.parse(json);
  } catch {
    return { captureError: "Value could not be serialized." };
  }
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

interface PrefixSummary {
  readonly messages: readonly (readonly [number, string])[];
  readonly system: { readonly bytes: number; readonly sha: string };
  readonly tools: { readonly bytes: number; readonly sha: string };
}

/** Sizes and hashes only, so no request text reaches the sidecar. */
function prefixSummary(payload: unknown): PrefixSummary {
  const sections = payloadSections(payload);
  return {
    messages: sections.messages.map((message) => [
      Buffer.byteLength(message),
      sha256(message).slice(0, 16),
    ]),
    system: {
      bytes: Buffer.byteLength(sections.system),
      sha: sha256(sections.system),
    },
    tools: {
      bytes: Buffer.byteLength(sections.tools),
      sha: sha256(sections.tools),
    },
  };
}

function alreadyTruncated(fd: number, bytes: number): boolean {
  const tail = Buffer.alloc(Math.min(bytes, 512));
  readSync(fd, tail, 0, tail.length, bytes - tail.length);
  try {
    const last = JSON.parse(
      tail.toString().trimEnd().split("\n").at(-1) ?? "null"
    );
    return (
      last?.note === "capture truncated" && typeof last.capBytes === "number"
    );
  } catch {
    return false;
  } // The tail may begin inside a long event.
}
const OPEN_FLAGS =
  // biome-ignore lint/suspicious/noBitwiseOperators: POSIX open flags are a bit mask.
  constants.O_CREAT |
  constants.O_RDWR |
  constants.O_APPEND |
  constants.O_NOFOLLOW;

function privateDirectory(path: string): void {
  mkdirSync(path, { mode: 0o700, recursive: true });
  if (!lstatSync(path).isDirectory()) {
    throw new Error("Not a private directory");
  }
  chmodSync(path, 0o700);
}

/** Synchronous append, as upstream: no unbounded async queue or pending writes
 * at process exit. All serialization and I/O is inside the no-throw boundary. */
function writer(root: string, directory: string, cap: number) {
  const capped = new Set<string>();
  return (file: string, value: Record<string, unknown>): void => {
    if (capped.has(file)) {
      return;
    }
    let fd: number | undefined;
    try {
      privateDirectory(root);
      privateDirectory(directory);
      const path = join(directory, file);
      fd = openSync(path, OPEN_FLAGS, 0o600);
      fchmodSync(fd, 0o600);
      const bytes = fstatSync(fd).size;
      if (alreadyTruncated(fd, bytes)) {
        capped.add(file);
        return;
      }
      const line = `${JSON.stringify({ t: Date.now(), ...value })}\n`;
      const marker = `${JSON.stringify({ capBytes: cap, note: "capture truncated", t: Date.now() })}\n`;
      if (bytes + Buffer.byteLength(line) + Buffer.byteLength(marker) > cap) {
        if (bytes + Buffer.byteLength(marker) <= cap) {
          appendFileSync(fd, marker);
        }
        capped.add(file);
        return;
      }
      appendFileSync(fd, line);
    } catch {
      // Diagnostics must never take a run down with them.
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          /* best effort */
        }
      }
    }
  };
}

export function debugCapture(
  directory: string | undefined,
  session: string,
  cap = CAP_BYTES
) {
  if (!directory) {
    return;
  }
  const write = writer(
    directory,
    join(directory, session.replace(UNSAFE_ID, "_")),
    cap
  );
  return {
    run({
      ctx,
      turn,
      toolCall,
    }: {
      readonly ctx: string;
      readonly turn: string;
      readonly toolCall?: string;
    }) {
      const base = {
        ctx,
        session,
        turn,
        ...(toolCall === undefined ? {} : { toolCall }),
      };
      return {
        note(note: string) {
          write("events.jsonl", { ...base, note });
        },
        stream(stream: StreamFn): StreamFn {
          return (model, context, options) => {
            const request = randomUUID();
            const identity = {
              ...base,
              model: model.id,
              provider: model.provider,
              request,
            };
            write("events.jsonl", { ...identity, note: "request start" });
            return stream(model, context, {
              ...options,
              onPayload: (payload, nativeModel) => {
                // Return undefined even if saving fails: never replace/mutate the body.
                write("requests.jsonl", {
                  ...identity,
                  messageCount: context.messages.length,
                  model: nativeModel.id,
                  payload: snapshot(payload),
                  provider: nativeModel.provider,
                  reasoning: options?.reasoning ?? "off",
                });
                // A small row per request outlives the full-request cap, so a long
                // session still shows where consecutive prefixes diverge.
                try {
                  write("prefix.jsonl", {
                    ...identity,
                    model: nativeModel.id,
                    provider: nativeModel.provider,
                    ...prefixSummary(payload),
                  });
                } catch {
                  // Diagnostics must never take a run down with them.
                }
              },
              onProviderStreamEvent: (event, nativeModel) => {
                write("events.jsonl", {
                  ...identity,
                  event: snapshot(event),
                  model: nativeModel.id,
                  provider: nativeModel.provider,
                });
              },
            });
          };
        },
      };
    },
  };
}
export type DebugCapture = NonNullable<ReturnType<typeof debugCapture>>;
