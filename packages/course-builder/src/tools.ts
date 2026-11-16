import { join } from "node:path";
import type { Tool } from "@earendil-works/pi-ai";
import type { WebClient } from "@learning-harness/web";
import { type Static, Type } from "typebox";
import { archiveText, loadPdf } from "./archive.ts";
import { type Build, PlanSchema } from "./schema.ts";
import { atomicWrite, sha256, writeJson } from "./storage.ts";

export const TOOL_TEXT_CHARS = 16_000;
const webSchema = Type.Object(
  {
    hash: Type.String(),
    openedAt: Type.String(),
    requestedUrl: Type.String(),
    title: Type.String(),
    url: Type.String(),
    version: Type.Literal(1),
  },
  { additionalProperties: false }
);
const range = {
  end: Type.Integer({ minimum: 1 }),
  start: Type.Integer({ minimum: 1 }),
};
const file = { path: Type.String(), source: Type.String() };
const readSchema = Type.Object(
  { ...file, ...range },
  { additionalProperties: false }
);
const fetchSchema = Type.Object(
  { offset: Type.Optional(Type.Integer({ minimum: 0 })), url: Type.String() },
  { additionalProperties: false }
);
const searchSchema = Type.Object(
  {
    limit: Type.Optional(Type.Integer({ maximum: 10, minimum: 1 })),
    query: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false }
);
export const declarations: Tool[] = [
  {
    description: `Read inclusive 1-based lines of an archived text file, numbered N|text. At most ${TOOL_TEXT_CHARS} characters; request a smaller range if it does not fit.`,
    name: "archive_read",
    parameters: readSchema,
  },
  {
    description: `Read inclusive 1-based PDF pages from stored text, with page numbers. At most ${TOOL_TEXT_CHARS} characters; request a smaller page range if it does not fit.`,
    name: "archive_pdf",
    parameters: readSchema,
  },
  {
    description:
      "Search for published level descriptions and missing material. Results are leads; open a page before citing it.",
    name: "web_search",
    parameters: searchSchema,
  },
  {
    description: `Open and save a public page before returning text. Returns at most ${TOOL_TEXT_CHARS} characters; continue the saved page with the returned character offset, without refetching.`,
    name: "web_fetch",
    parameters: fetchSchema,
  },
  {
    description:
      "Submit the seven proposals and chapters for code validation. Problems are returned for at most two repairs; do not call with a partial plan.",
    name: "finish_outline",
    parameters: PlanSchema,
  },
];
export const localKey = (source: string, path: string) =>
  JSON.stringify([source, path]);
export interface ReaderContext {
  build: Build;
  opened: Set<string>;
  pages: Map<string, { text: string; url: string }>;
  root: string;
  searches: string[];
  signal?: AbortSignal;
  web: WebClient;
}
async function fetchPage(
  context: ReaderContext,
  args: Static<typeof fetchSchema>
): Promise<string> {
  let page = context.pages.get(args.url);
  if (!page) {
    if (args.offset) {
      throw new Error("Open the page at offset 0 first.");
    }
    const fetched = await context.web.fetch(args.url, context.signal);
    const hash = sha256(`${fetched.url}\n${fetched.markdown}`);
    await atomicWrite(
      join(context.root, "archive/web", `${hash}.md`),
      fetched.markdown
    );
    await writeJson(
      join(context.root, "archive/web", `${hash}.json`),
      webSchema,
      {
        hash,
        openedAt: new Date().toISOString(),
        requestedUrl: args.url,
        title: fetched.title,
        url: fetched.url,
        version: 1,
      }
    );
    page = { text: fetched.markdown, url: fetched.url };
    context.pages.set(args.url, page);
    context.pages.set(fetched.url, page);
    context.opened.add(args.url);
    context.opened.add(fetched.url);
    for (const url of [args.url, fetched.url]) {
      if (!context.build.opened.includes(url)) {
        context.build.opened.push(url);
      }
    }
  }
  const offset = args.offset ?? 0;
  if (offset > page.text.length) {
    throw new Error(`Offset exceeds page length ${page.text.length}.`);
  }
  const end = Math.min(page.text.length, offset + TOOL_TEXT_CHARS);
  return (
    `URL: ${page.url}\nCharacters ${offset}-${end} of ${page.text.length}\n${page.text.slice(offset, end)}\n` +
    (end < page.text.length
      ? `Continue with web_fetch url=${JSON.stringify(page.url)} offset=${end}.`
      : "End of saved page.")
  );
}
async function readArchive(
  context: ReaderContext,
  name: string,
  args: Static<typeof readSchema>
): Promise<string> {
  const entry = context.build.sources
    .find((source) => source.id === args.source)
    ?.files.find((candidate) => candidate.path === args.path);
  if (!entry) {
    throw new Error(
      "Unknown source or file. Use exact source ID and path from the packet."
    );
  }
  if (args.end < args.start) {
    throw new Error("end must be at least start.");
  }
  let result: string;
  if (name === "archive_read" && entry.kind === "text") {
    const lines = (await archiveText(context.root, entry)).split("\n");
    if (args.end > lines.length) {
      throw new Error(`File has ${lines.length} lines.`);
    }
    result = lines
      .slice(args.start - 1, args.end)
      .map((line, i) => `${args.start + i}|${line}`)
      .join("\n");
  } else if (name === "archive_pdf" && entry.kind === "pdf") {
    const pdf = await loadPdf(
      join(context.root, "archive/pdf-text", entry.hash, "text.json")
    );
    if (args.end > pdf.pageCount) {
      throw new Error(`PDF has ${pdf.pageCount} pages.`);
    }
    result = pdf.pages
      .slice(args.start - 1, args.end)
      .map(
        (page) =>
          `--- Page ${page.number} (label ${page.label}) ---\n${page.markdown}`
      )
      .join("\n");
  } else {
    throw new Error("Use archive_read for text, archive_pdf for PDF.");
  }
  if (result.length > TOOL_TEXT_CHARS) {
    throw new Error(
      `Range has ${result.length} characters, limit ${TOOL_TEXT_CHARS}. Request a smaller range.`
    );
  }
  context.build.reads.push({
    ...args,
    kind: name === "archive_pdf" ? "pdf" : "text",
  });
  context.opened.add(localKey(args.source, args.path));
  return result;
}
export async function executeRead(
  context: ReaderContext,
  name: string,
  args: unknown
): Promise<string> {
  if (name === "web_search") {
    const input = args as Static<typeof searchSchema>;
    const results = await context.web.search(
      input.query,
      input.limit,
      context.signal
    );
    context.searches.push(input.query);
    if (!context.build.searches.includes(input.query)) {
      context.build.searches.push(input.query);
    }
    return JSON.stringify(results);
  }
  if (name === "web_fetch") {
    return fetchPage(context, args as Static<typeof fetchSchema>);
  }
  return readArchive(context, name, args as Static<typeof readSchema>);
}
