import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, relative, sep } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { type Static, type TObject, type TSchema, Type } from "typebox";
import { Value } from "typebox/value";
import {
  type FolderSource,
  guardedPath,
  noFolders,
  type Policy,
  searchRoots,
  snapshot,
} from "./access.ts";
import { type Protection, SourceAccessError } from "./paths.ts";
import { type TextReadProvenance, textReadProvenance } from "./provenance.ts";
import {
  capOutput,
  formatSize,
  GREP_MAX_LINE_LENGTH,
  isBinaryFile,
  isDiscoveryNoise,
  MAX_LINES,
  MAX_OUTPUT_BYTES,
  matchGlob,
  readTextSlice,
  truncateGrepLine,
  WALK_TIMEOUT_MS,
  walkFiles,
} from "./text.ts";

/**
 * read / ls / find / grep over the learner's allowed folders: LearnHarness 713377f
 * `src/agent/tools/{read,ls,find,grep}.ts`. Schemas, output formats, limits and notices are
 * copied; descriptions change only where access is always restricted and reads are text-only
 * (spec §11). Read-only by construction: no shell, no writes.
 */

export type SourceTool = "read" | "ls" | "find" | "grep";

/** Saved with each successful result so history can show exactly what the tutor received. */
export interface SourceReadDetails {
  readonly ok: true;
  readonly provenance?: TextReadProvenance;
  readonly source: {
    readonly tool: SourceTool;
    /** The path or pattern as the tutor asked for it. */
    readonly target: string;
    /** The exact text the tutor received. */
    readonly text: string;
  };
}

interface OperationResult {
  readonly provenance?: TextReadProvenance;
  readonly text: string;
}

export interface SourceAccess {
  readonly folders: FolderSource;
  readonly protection: Protection;
}

const LS_LIMIT = 500;
const FIND_LIMIT = 1000;
const GREP_LIMIT = 100;
const GREP_MAX_FILE_BYTES = 2 * 1024 * 1024;

const readInput = Type.Object({
  limit: Type.Optional(
    Type.Integer({ description: "Maximum number of lines to read", minimum: 1 })
  ),
  offset: Type.Optional(
    Type.Integer({
      description: "Line number to start reading from (1-indexed)",
      minimum: 1,
    })
  ),
  path: Type.String({
    description: "Path to the file to read (relative or absolute)",
    minLength: 1,
  }),
});
const lsInput = Type.Object({
  limit: Type.Optional(
    Type.Integer({
      description: "Maximum number of entries to return (default: 500)",
    })
  ),
  path: Type.Optional(
    Type.String({
      description:
        "Directory to list. Default: the allowed folder paths. Explicit relative paths are home-relative.",
    })
  ),
});
const findInput = Type.Object({
  limit: Type.Optional(
    Type.Integer({
      description: "Maximum total results across all roots (default: 1000)",
    })
  ),
  path: Type.Optional(
    Type.String({
      description:
        "Directory to search. Default: all allowed folders. Explicit relative paths are home-relative.",
    })
  ),
  pattern: Type.String({
    description:
      "Glob pattern, e.g. '*.ts', '**/*.json', or 'src/**/*.spec.ts'; matched relative to each search root",
    minLength: 1,
  }),
});
const grepInput = Type.Object({
  context: Type.Optional(
    Type.Integer({
      description:
        "Number of lines to show before and after each match (default: 0)",
      minimum: 0,
    })
  ),
  glob: Type.Optional(
    Type.String({
      description:
        "Filter files by glob pattern, e.g. '*.ts' or '**/*.spec.ts'",
    })
  ),
  ignoreCase: Type.Optional(
    Type.Boolean({ description: "Case-insensitive search (default: false)" })
  ),
  limit: Type.Optional(
    Type.Integer({
      description: "Maximum number of matches to return (default: 100)",
      minimum: 1,
    })
  ),
  literal: Type.Optional(
    Type.Boolean({
      description:
        "Treat pattern as literal string instead of regex (default: false)",
    })
  ),
  path: Type.Optional(
    Type.String({
      description:
        "Directory or file to search. Default: all allowed folders. Explicit relative paths are home-relative.",
    })
  ),
  pattern: Type.String({
    description: "Search pattern (regex or literal string)",
    minLength: 1,
  }),
});

function failure(message: string) {
  return {
    content: [{ text: message, type: "text" as const }],
    details: { error: message, ok: false },
    isError: true,
  };
}

/** Wrap one operation: snapshot the policy, run, and turn access or filesystem errors into a
 * tool error the model sees and recovers from. Unexpected errors still throw. */
function sourceTool<S extends TSchema>(input: {
  readonly access: SourceAccess;
  readonly description: string;
  readonly name: SourceTool;
  readonly label: string;
  readonly parameters: S;
  readonly target: (params: Static<S>) => string;
  readonly run: (
    params: Static<S>,
    policy: Policy,
    signal: AbortSignal | undefined
  ) => Promise<string | OperationResult>;
}): AgentTool<TSchema> {
  return {
    description: input.description,
    execute: async (_id, params: unknown, signal) => {
      if (!Value.Check(input.parameters, params)) {
        return failure(
          `Invalid arguments for ${input.name}: ${[...Value.Errors(input.parameters, params)].map((e) => e.message).join("; ")}`
        );
      }
      let result: string | OperationResult;
      try {
        const policy = await snapshot(
          input.access.folders,
          input.access.protection
        );
        result = await input.run(params, policy, signal);
      } catch (error) {
        if (error instanceof SourceAccessError || error instanceof RangeError) {
          return failure(error.message);
        }
        if (error instanceof Error && "code" in error) {
          return failure(`Cannot read: ${error.message}`);
        }
        throw error;
      }
      const { text, provenance } =
        typeof result === "string" ? { text: result } : result;
      const details: SourceReadDetails = {
        ok: true,
        ...(provenance ? { provenance } : {}),
        source: { target: input.target(params), text, tool: input.name },
      };
      return { content: [{ text, type: "text" as const }], details };
    },
    executionMode: "sequential",
    label: input.label,
    name: input.name,
    parameters: input.parameters,
  };
}

const PROBER_V2_SOURCE_TEXT: Readonly<
  Record<SourceTool, Readonly<Record<string, string>>>
> = {
  find: {
    description:
      "Find files by glob in allowed roots; paths are relative for an explicit root, absolute otherwise. Sensitive/noise locations are excluded; output may be truncated.",
    limit: `Maximum total results, default ${FIND_LIMIT}.`,
    path: "Directory; defaults to allowed roots; home-relative.",
    pattern: "Glob relative to search roots, e.g. **/*.md.",
  },
  grep: {
    context: "Lines before/after each match, default 0.",
    description:
      "Search allowed text with paths/line numbers; protected locations are excluded and output/long lines may be truncated.",
    glob: "Filename glob filter.",
    ignoreCase: "Case-insensitive matching, default false.",
    limit: `Maximum matches, default ${GREP_LIMIT}.`,
    literal: "Literal instead of regex matching, default false.",
    path: "File/directory; defaults to allowed roots; home-relative.",
    pattern: "Regular expression, or literal text when literal is true.",
  },
  ls: {
    description:
      "List allowed folders, or an allowed directory's sorted entries including dotfiles; output may be truncated.",
    limit: `Maximum entries, default ${LS_LIMIT}.`,
    path: "Directory; omit for allowed roots; relative paths are home-based.",
  },
  read: {
    description: `Read allowed local text, up to ${MAX_LINES} lines or ${MAX_OUTPUT_BYTES / 1024}KB; continue with offset for missing content. Images/binary files are unsupported. Each line is shown as N|text, where N is its line number in the file; cite lineStart and lineEnd from those numbers and leave "N|" out of quotes.`,
    limit: "Maximum lines to read.",
    offset: "First file line, 1-based.",
    path: "Relative (home-based) or absolute file path.",
  },
};

function withNotices(body: string, notices: readonly string[]): string {
  return notices.length > 0 ? `${body}\n\n[${notices.join(". ")}]` : body;
}

async function directoryRoots(roots: readonly string[]): Promise<void> {
  for (const root of roots) {
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(root);
    } catch (error) {
      throw new SourceAccessError(`Path not found: ${root}`, { cause: error });
    }
    if (!info.isDirectory()) {
      throw new SourceAccessError(`Not a directory: ${root}`);
    }
  }
}

export function sourceTools(
  access: SourceAccess,
  proberV2 = false
): readonly AgentTool<TSchema>[] {
  const tools = [
    sourceTool({
      access,
      description: `Read the contents of a text file. Output is truncated to 2000 lines or ${formatSize(MAX_OUTPUT_BYTES)} (whichever is hit first). Use offset/limit for large files. When you need the full file, continue with offset until complete. Use pdf for PDFs; images and other binary files cannot be read. Only the learner's allowed folders are readable and protected-location denials apply; use ls without a path to discover the allowed folders.`,
      label: "Read file",
      name: "read",
      parameters: readInput,
      run: async ({ path, offset, limit }, policy, signal) => {
        const absolute = guardedPath(path, policy);
        // PDF syntax need not contain NUL bytes, so suffix routing precedes the binary probe.
        if (absolute.toLowerCase().endsWith(".pdf")) {
          throw new SourceAccessError(
            `${absolute} is a PDF. Use the pdf tool with its path and your specific question.`
          );
        }
        if (await isBinaryFile(absolute)) {
          throw new SourceAccessError(
            `${absolute} is not a text file. Use pdf for PDFs; images and other binary files cannot be read. Ask for a text excerpt of other unsupported formats.`
          );
        }
        const text = await readFile(absolute, { encoding: "utf8", signal });
        const slice = readTextSlice(text, offset, limit);
        return {
          provenance: textReadProvenance(absolute, text, slice),
          text: slice.text,
        };
      },
      target: ({ path }) => path,
    }),
    sourceTool({
      access,
      description: `List directory contents, or list the allowed folder paths when no path is supplied. Inspect a listed folder by supplying its path. Returns entries sorted alphabetically, with '/' suffix for directories. Includes dotfiles. Output is truncated to ${LS_LIMIT} entries or ${formatSize(MAX_OUTPUT_BYTES)} (whichever is hit first).`,
      label: "List folder",
      name: "ls",
      parameters: lsInput,
      run: async ({ path, limit }, policy) => {
        const effectiveLimit = Math.max(0, limit ?? LS_LIMIT);
        if (!path) {
          if (policy.folders.length === 0) {
            throw noFolders();
          }
          const notices = [...policy.notices];
          const { content, truncated } = capOutput([
            "Allowed folders:",
            ...policy.folders.slice(0, effectiveLimit),
          ]);
          if (policy.folders.length > effectiveLimit) {
            notices.push(`${effectiveLimit} entries limit`);
          }
          if (truncated) {
            notices.push(`${formatSize(MAX_OUTPUT_BYTES)} limit`);
          }
          return withNotices(content, notices);
        }
        const directory = guardedPath(path, policy);
        await directoryRoots([directory]);
        const entries = await readdir(directory);
        entries.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));
        const lines: string[] = [];
        let entryLimitReached = false;
        for (const entry of entries) {
          let isDirectory: boolean;
          try {
            const full = guardedPath(join(directory, entry), policy);
            isDirectory = (await stat(full)).isDirectory();
          } catch {
            // Skip entries that cannot be checked or stat'ed, as upstream does.
            continue;
          }
          if (isDiscoveryNoise(entry, isDirectory)) {
            continue;
          }
          if (lines.length >= effectiveLimit) {
            entryLimitReached = true;
            break;
          }
          lines.push(isDirectory ? `${entry}/` : entry);
        }
        if (lines.length === 0) {
          return "Directory is empty";
        }
        const { content, truncated } = capOutput(lines);
        const notices: string[] = [];
        if (entryLimitReached) {
          notices.push(`${effectiveLimit} entries limit`);
        }
        if (truncated) {
          notices.push(`${formatSize(MAX_OUTPUT_BYTES)} limit`);
        }
        return notices.length > 0
          ? `${content}\n\n[Truncated: ${notices.join(", ")}]`
          : content;
      },
      target: ({ path }) => path ?? "Allowed folders",
    }),
    sourceTool({
      access,
      description: `Search for files by glob pattern. Returns paths relative to an explicit search directory, or absolute paths when searching the allowed folders by default. Use ls without a path to discover allowed roots. Ignores node_modules, .git, and Library directories, and skips known sensitive locations (including agent transcripts, credential stores and browser profiles), plus .env/.env.* files. Output is truncated to ${FIND_LIMIT} total results or ${formatSize(MAX_OUTPUT_BYTES)} (whichever is hit first).`,
      label: "Find files",
      name: "find",
      parameters: findInput,
      run: async ({ pattern, path, limit }, policy, signal) => {
        if (signal?.aborted) {
          return "Operation aborted";
        }
        const { roots, multiRoot } = searchRoots(path, policy);
        await directoryRoots(roots);
        const notices = multiRoot ? [...policy.notices] : [];
        const effectiveLimit = limit ?? FIND_LIMIT;
        const matches: string[] = [];
        const deadline = Date.now() + WALK_TIMEOUT_MS;
        let limitReached = false;
        let timedOut = false;
        let aborted = false;
        for (const root of roots) {
          const result = await walkFiles(
            root,
            (file) => {
              const rel = relative(root, file).split(sep).join("/");
              if (!matchGlob(rel, pattern)) {
                return false;
              }
              if (matches.length >= effectiveLimit) {
                limitReached = true;
                return true;
              }
              matches.push(multiRoot ? file : rel);
              return false;
            },
            { deadline, denied: policy.denied, signal }
          );
          timedOut ||= result.timedOut;
          aborted ||= result.aborted;
          if (timedOut || aborted || limitReached) {
            break;
          }
        }
        if (aborted) {
          return withNotices(
            matches.length > 0
              ? `${capOutput(matches).content}\n\n[search aborted — partial results]`
              : "Search aborted before any results.",
            notices
          );
        }
        if (matches.length === 0 && !limitReached) {
          return withNotices(
            timedOut
              ? "Search timed out after 10s with no matches yet. Narrow the search to a subdirectory."
              : "No files found matching pattern",
            notices
          );
        }
        const { content, truncated } = capOutput(matches);
        if (limitReached || matches.length >= effectiveLimit) {
          notices.push(`${effectiveLimit} results limit reached`);
        }
        if (truncated) {
          notices.push(`${formatSize(MAX_OUTPUT_BYTES)} limit reached`);
        }
        if (timedOut) {
          notices.push(
            "search timed out after 10s — partial results, narrow the directory"
          );
        }
        return withNotices(content, notices);
      },
      target: ({ pattern, path }) => (path ? `${pattern} in ${path}` : pattern),
    }),
    sourceTool({
      access,
      description: `Search file contents for a pattern. Returns matching lines with file paths and line numbers; default searches of allowed folders use absolute paths. Use ls without a path to discover allowed roots. Ignores node_modules, .git, and Library directories, and skips known sensitive locations (e.g. ~/.ssh, ~/.aws, ~/.claude, browser profiles and this app's credential store), plus .env/.env.* files. Output is truncated to ${GREP_LIMIT} matches or ${formatSize(MAX_OUTPUT_BYTES)} (whichever is hit first). Long lines are truncated to ${GREP_MAX_LINE_LENGTH} chars.`,
      label: "Search text",
      name: "grep",
      parameters: grepInput,
      run: (params, policy, signal) => grep(params, policy, signal),
      target: ({ pattern, path }) => (path ? `${pattern} in ${path}` : pattern),
    }),
  ];
  if (!proberV2) {
    return tools;
  }
  return tools.map((tool) => {
    const text = PROBER_V2_SOURCE_TEXT[tool.name as SourceTool];
    const parameters = structuredClone(tool.parameters) as TObject;
    for (const [name, property] of Object.entries(parameters.properties)) {
      const { description: _description, ...field } = property as TSchema & {
        description?: string;
      };
      parameters.properties[name] = {
        ...field,
        ...(text[name] ? { description: text[name] } : {}),
      };
    }
    return {
      ...tool,
      description: text.description ?? tool.description,
      parameters,
    };
  });
}

async function grep(
  input: Static<typeof grepInput>,
  policy: Policy,
  signal: AbortSignal | undefined
): Promise<string> {
  if (signal?.aborted) {
    return "Operation aborted";
  }
  const { roots, multiRoot } = searchRoots(input.path, policy);
  const notices = multiRoot ? [...policy.notices] : [];
  let regex: RegExp;
  try {
    regex = new RegExp(
      input.literal
        ? input.pattern.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")
        : input.pattern,
      input.ignoreCase ? "i" : undefined
    );
  } catch (error) {
    throw new SourceAccessError(
      `Invalid regular expression: ${(error as Error).message}`,
      { cause: error }
    );
  }
  const contextLines = input.context && input.context > 0 ? input.context : 0;
  const effectiveLimit = Math.max(1, input.limit ?? GREP_LIMIT);
  const files: { file: string; root: string; isDirectory: boolean }[] = [];
  const deadline = Date.now() + WALK_TIMEOUT_MS;
  let timedOut = false;
  let aborted = false;
  for (const root of roots) {
    let info: Awaited<ReturnType<typeof stat>>;
    try {
      info = await stat(root);
    } catch (error) {
      throw new SourceAccessError(`Path not found: ${root}`, { cause: error });
    }
    if (info.isDirectory()) {
      const result = await walkFiles(
        root,
        (file) => {
          if (
            input.glob &&
            !matchGlob(relative(root, file).split(sep).join("/"), input.glob)
          ) {
            return false;
          }
          files.push({ file, isDirectory: true, root });
          return false;
        },
        { deadline, denied: policy.denied, signal }
      );
      timedOut ||= result.timedOut;
      aborted ||= result.aborted;
    } else {
      files.push({ file: root, isDirectory: false, root });
    }
    if (timedOut || aborted) {
      break;
    }
  }
  const out: string[] = [];
  let matchCount = 0;
  let limitReached = false;
  let linesTruncated = false;
  const scanDeadline = Date.now() + WALK_TIMEOUT_MS;
  let scanTimedOut = false;
  for (const { file, root, isDirectory } of files) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    if (Date.now() > scanDeadline) {
      scanTimedOut = true;
      break;
    }
    if (matchCount >= effectiveLimit) {
      limitReached = true;
      break;
    }
    let content: string;
    try {
      if ((await stat(file)).size > GREP_MAX_FILE_BYTES) {
        continue;
      }
      if (await isBinaryFile(file)) {
        continue;
      }
      content = await readFile(file, "utf8");
    } catch {
      continue;
    }
    const lines = content
      .replace(/\r\n/gu, "\n")
      .replace(/\r/gu, "\n")
      .split("\n");
    let name: string;
    if (multiRoot) {
      name = file;
    } else if (isDirectory) {
      name = relative(root, file).split(sep).join("/");
    } else {
      name = basename(file);
    }
    for (let i = 0; i < lines.length; i++) {
      if (!regex.test(lines[i] ?? "")) {
        continue;
      }
      if (matchCount >= effectiveLimit) {
        limitReached = true;
        break;
      }
      matchCount++;
      const start = Math.max(1, i + 1 - contextLines);
      const end = Math.min(lines.length, i + 1 + contextLines);
      for (let current = start; current <= end; current++) {
        const { text, wasTruncated } = truncateGrepLine(
          lines[current - 1] ?? ""
        );
        linesTruncated ||= wasTruncated;
        out.push(
          current === i + 1
            ? `${name}:${current}: ${text}`
            : `${name}-${current}- ${text}`
        );
      }
    }
    if (limitReached) {
      break;
    }
  }
  if (aborted) {
    return withNotices(
      out.length > 0
        ? `${capOutput(out).content}\n\n[search aborted — partial results]`
        : "Search aborted before any results.",
      notices
    );
  }
  if (out.length === 0) {
    return withNotices(
      timedOut || scanTimedOut
        ? "Search timed out after 10s with no matches yet. Narrow the search to a subdirectory."
        : "No matches found",
      notices
    );
  }
  const { content, truncated } = capOutput(out);
  if (limitReached || matchCount >= effectiveLimit) {
    notices.push(`${effectiveLimit} matches limit reached`);
  }
  if (linesTruncated) {
    notices.push(
      `Some lines truncated to ${GREP_MAX_LINE_LENGTH} chars. Use read tool to see full lines`
    );
  }
  if (truncated) {
    notices.push(`${formatSize(MAX_OUTPUT_BYTES)} limit reached`);
  }
  if (timedOut || scanTimedOut) {
    notices.push(
      "search timed out after 10s — partial results, narrow the directory"
    );
  }
  return withNotices(content, notices);
}
