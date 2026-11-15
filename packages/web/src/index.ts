import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { checkURL, type GuardOptions } from "./guard.ts";

export interface SearchResult {
  readonly description: string;
  readonly title: string;
  readonly url: string;
}
export interface WebPage {
  readonly markdown: string;
  readonly title: string;
  readonly url: string;
}
export interface WebClient {
  fetch: (url: string, signal?: AbortSignal) => Promise<WebPage>;
  search: (
    query: string,
    limit?: number,
    signal?: AbortSignal
  ) => Promise<SearchResult[]>;
}

/** ketch-cli 0.21.1 bin/ketch.js resolves its optional platform package locally.
 * Anchor there as well: pnpm doesn't expose that dependency to this package. */
export function resolveKetchBinary(
  from: string | URL = import.meta.url
): string | null {
  try {
    const require = createRequire(from);
    const fromKetch = createRequire(require.resolve("ketch-cli/package.json"));
    const manifest = fromKetch.resolve(
      `@ketch-cli/${process.platform}-${process.arch}/package.json`
    );
    const binary = join(
      dirname(manifest),
      "bin",
      process.platform === "win32" ? "ketch.exe" : "ketch"
    );
    return runnable(binary) ? binary : null;
  } catch {
    return null;
  }
}
function runnable(binary: string): boolean {
  const result = spawnSync(binary, ["--version"], { stdio: "ignore" });
  return !result.error && result.status === 0;
}

/** Stream instead of execFile's bounded maxBuffer. No shell, timeout or output cap.
 * Keep streams open through close so cancellation doesn't turn into a SIGPIPE. */
export async function runKetch(
  binary: string,
  args: readonly string[],
  signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted();
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(binary, [...args], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const abort = () => {
      child.kill("SIGTERM");
    };
    signal?.addEventListener("abort", abort, { once: true });
    // Abort may arrive between the initial check and listener registration.
    if (signal?.aborted) {
      abort();
    }
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", reject);
    child.once("close", (code, exitSignal) => {
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      if (code === 0) {
        resolve(Buffer.concat(stdout).toString("utf8"));
      } else {
        reject(
          new Error(
            "Ketch failed (" +
              (code ?? exitSignal) +
              "): " +
              Buffer.concat(stderr).toString("utf8")
          )
        );
      }
    });
  });
}
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid Ketch JSON: expected object");
  }
  return value as Record<string, unknown>;
}
function string(value: Record<string, unknown>, field: string): string {
  const text = value[field];
  if (typeof text !== "string") {
    throw new Error(`Invalid Ketch JSON: missing ${field} string`);
  }
  return text;
}
function decodeSearch(text: string): SearchResult[] {
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value)) {
    throw new Error("Invalid Ketch JSON: expected search array");
  }
  return value.map((item) => {
    const row = object(item);
    return {
      description: string(row, "description"),
      title: string(row, "title"),
      url: string(row, "url"),
    };
  });
}
function decodePage(text: string, verbatim: boolean): WebPage {
  const row = object(JSON.parse(text));
  return {
    markdown: string(row, verbatim ? "raw_html" : "markdown"),
    title: string(row, "title"),
    url: string(row, "url"),
  };
}
/** Tests can supply an executable and DNS/transport seam, never a guard bypass. */
export function createWebClient(
  binary?: string | null,
  guard: GuardOptions = {}
): WebClient | null {
  const executable = binary === undefined ? resolveKetchBinary() : binary;
  if (!executable || (binary !== undefined && !runnable(executable))) {
    return null;
  }
  return {
    fetch: async (url, signal) => {
      const checked = await checkURL(url, {
        ...guard,
        ...(signal ? { signal } : {}),
      });
      const mediaType = checked.contentType
        ?.split(";")[0]
        ?.trim()
        .toLowerCase();
      const verbatim =
        mediaType === "text/plain" || mediaType === "text/markdown";
      // Ketch 0.21.1 has no text/markdown passthrough (scrape --help): its markdown
      // conversion escapes raw Markdown and collapses lines. --raw --json exposes
      // the unchanged body as raw_html; drop this workaround when passthrough exists.
      return decodePage(
        await runKetch(
          executable,
          ["scrape", checked.url, ...(verbatim ? ["--raw"] : []), "--json"],
          signal
        ),
        verbatim
      );
    },
    search: async (query, limit, signal) =>
      decodeSearch(
        await runKetch(
          executable,
          [
            "search",
            "--json",
            ...(limit === undefined ? [] : ["--limit", String(limit)]),
            "--",
            query,
          ],
          signal
        )
      ),
  };
}
