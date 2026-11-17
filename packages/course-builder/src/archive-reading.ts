import { realpath } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { type Static, Type } from "typebox";
import { archiveText, hashFile, loadPdf } from "./archive.ts";
import type { ArchiveFile, Source } from "./schema.ts";

export const TOOL_TEXT_CHARS = 16_000;
export const archiveReadSchema = Type.Object(
  {
    end: Type.Integer({ minimum: 1 }),
    path: Type.String({
      description:
        "Exact file path from the source inventory, not a host path.",
    }),
    source: Type.String({
      description: "Source ID from the source inventory.",
    }),
    start: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false }
);
export type ArchiveRange = Static<typeof archiveReadSchema>;

async function contained(root: string, path: string): Promise<void> {
  const base = await realpath(join(root, "archive"));
  const rel = relative(base, await realpath(path));
  if (rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep)) {
    throw new Error("Archived file leaves the archive.");
  }
}

async function archiveIO<T>(
  source: string,
  file: ArchiveFile,
  read: () => Promise<T>
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    // Filesystem and PDF-store errors include host paths. Only our path-free
    // containment error and inventory-relative integrity error are model-safe.
    const reason =
      error instanceof Error &&
      (error.message === "Archived file leaves the archive." ||
        error.message === `Corrupt archive file: ${file.path}`)
        ? error.message
        : "Archive data is missing, invalid or unreadable.";
    throw new Error(
      `Cannot read archived file ${source}/${file.path}: ${reason}`,
      { cause: error }
    );
  }
}

export function loadArchivePdf(
  root: string,
  source: string,
  file: ArchiveFile
) {
  return archiveIO(source, file, async () => {
    const bytes = join(root, "archive/files", file.hash);
    await contained(root, bytes);
    if ((await hashFile(bytes)) !== file.hash) {
      throw new Error(`Corrupt archive file: ${file.path}`);
    }
    const path = join(root, "archive/pdf-text", file.hash, "text.json");
    await contained(root, path);
    return loadPdf(path);
  });
}

/** Resolve by the owning course/build's source inventory and hash, never a supplied host path. */
export async function readArchiveRange(
  root: string,
  sources: readonly Source[],
  name: string,
  args: ArchiveRange
): Promise<{ text: string; fileHash: string }> {
  const entry = sources
    .find((source) => source.id === args.source)
    ?.files.find((file) => file.path === args.path);
  if (!entry) {
    throw new Error(
      "Unknown source or file. Use the exact source ID and file path from the source inventory."
    );
  }
  if (
    !(Number.isSafeInteger(args.start) && Number.isSafeInteger(args.end)) ||
    args.start < 1 ||
    args.end < args.start
  ) {
    throw new Error("Use an inclusive 1-based range with end at least start.");
  }
  let text: string;
  if (name === "archive_read" && entry.kind === "text") {
    const data = await archiveIO(args.source, entry, async () => {
      await contained(root, join(root, "archive/files", entry.hash));
      return archiveText(root, entry);
    });
    const lines = data.split("\n");
    if (args.end > lines.length) {
      throw new Error(`File has ${lines.length} lines.`);
    }
    text = lines
      .slice(args.start - 1, args.end)
      .map((line, i) => `${args.start + i}|${line}`)
      .join("\n");
  } else if (name === "archive_pdf" && entry.kind === "pdf") {
    const pdf = await loadArchivePdf(root, args.source, entry);
    if (args.end > pdf.pageCount) {
      throw new Error(`PDF has ${pdf.pageCount} pages.`);
    }
    text = pdf.pages
      .slice(args.start - 1, args.end)
      .map(
        (page) =>
          `--- Page ${page.number} (label ${page.label}) ---\n${page.markdown}`
      )
      .join("\n");
  } else {
    throw new Error("Use archive_read for text, archive_pdf for PDF.");
  }
  if (text.length > TOOL_TEXT_CHARS) {
    throw new Error(
      `Range has ${text.length} characters, limit ${TOOL_TEXT_CHARS}. Request a smaller range.`
    );
  }
  return { fileHash: entry.hash, text };
}
