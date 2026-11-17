import { createHash } from "node:crypto";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import {
  type ArchiveRange,
  archiveReadSchema,
  TOOL_TEXT_CHARS,
} from "@learning-harness/course-builder";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

export interface ArchiveReader {
  list: () => Promise<
    readonly {
      source: string;
      path: string;
      kind: string;
      lines?: number;
      pages?: number;
    }[]
  >;
  read: (
    name: string,
    range: ArchiveRange
  ) => Promise<{ text: string; fileHash: string }>;
}
const listSchema = Type.Object(
  {
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
  },
  { additionalProperties: false }
);
const hash = (text: string) => createHash("sha256").update(text).digest("hex");
function failure(error: unknown) {
  return {
    content: [
      {
        text: error instanceof Error ? error.message : String(error),
        type: "text" as const,
      },
    ],
    details: { ok: false },
    isError: true,
  };
}
export function archiveTools(reader: ArchiveReader): AgentTool<TSchema>[] {
  return [
    {
      description: `List this course's archived source IDs and files (not host paths). Continue with the returned offset. At most ${TOOL_TEXT_CHARS} characters.`,
      execute: async (_id, input: unknown, signal) => {
        if (!Value.Check(listSchema, input)) {
          return failure("Use an optional nonnegative offset.");
        }
        try {
          signal?.throwIfAborted();
          const files = await reader.list();
          const offset = input.offset ?? 0;
          if (offset > files.length) {
            throw new Error(`Only ${files.length} files exist.`);
          }
          const selected: (typeof files)[number][] = [];
          let size = 200;
          for (const file of files.slice(offset)) {
            const bytes = JSON.stringify(file).length + 1;
            if (size + bytes > TOOL_TEXT_CHARS) {
              break;
            }
            selected.push(file);
            size += bytes;
          }
          if (!selected.length && offset < files.length) {
            throw new Error("One file listing exceeds the output limit.");
          }
          const next = offset + selected.length;
          const text = JSON.stringify({
            files: selected,
            next: next < files.length ? next : null,
            total: files.length,
          });
          return {
            content: [{ text, type: "text" }],
            details: {
              ok: true,
              source: { target: "Course sources", text, tool: "archive_list" },
            },
          };
        } catch (error) {
          return failure(error);
        }
      },
      executionMode: "sequential",
      label: "Course archive",
      name: "archive_list",
      parameters: listSchema,
    },
    ...(["archive_read", "archive_pdf"] as const).map(
      (name): AgentTool<TSchema> => ({
        description: `Read this course's archived ${name === "archive_read" ? "text by inclusive 1-based lines, numbered N|text" : "PDF text by inclusive 1-based pages, with page markers"}. Use source and path from archive_list. At most ${TOOL_TEXT_CHARS} characters; shrink an oversized range. Cite the saved aN handle with an exact quote: whitespace may differ, all other characters must match. Preserve line prefixes in text quotes; keep PDF quotes within one page, excluding its marker.`,
        execute: async (_id, input: unknown, signal) => {
          if (!Value.Check(archiveReadSchema, input)) {
            return failure(
              "Use source, path, start and end from archive_list."
            );
          }
          try {
            signal?.throwIfAborted();
            const result = await reader.read(name, input);
            const target = `${input.source}/${input.path} — ${name === "archive_pdf" ? "pages" : "lines"} ${input.start}–${input.end}`;
            return {
              content: [{ text: result.text, type: "text" }],
              details: {
                archive: {
                  ...input,
                  fileHash: result.fileHash,
                  snapshotHash: hash(result.text),
                },
                ok: true,
                source: { target, text: result.text, tool: name },
              },
            };
          } catch (error) {
            return failure(error);
          }
        },
        executionMode: "sequential",
        label: name === "archive_read" ? "Archived text" : "Archived PDF",
        name,
        parameters: archiveReadSchema,
      })
    ),
  ];
}
export const archiveSuccessSchema = Type.Object({
  archive: Type.Object({
    end: Type.Integer({ minimum: 1 }),
    fileHash: Type.String(),
    path: Type.String(),
    snapshotHash: Type.String(),
    source: Type.String(),
    start: Type.Integer({ minimum: 1 }),
  }),
  ok: Type.Literal(true),
  source: Type.Object({
    target: Type.String(),
    text: Type.String(),
    tool: Type.Union([
      Type.Literal("archive_read"),
      Type.Literal("archive_pdf"),
    ]),
  }),
});
