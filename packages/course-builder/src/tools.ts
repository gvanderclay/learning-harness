import type { Tool } from "@earendil-works/pi-ai";
import type { WebClient } from "@learning-harness/web";
import { type Static, Type } from "typebox";
import {
  readArchiveRange,
  archiveReadSchema as readSchema,
  TOOL_TEXT_CHARS,
} from "./archive-reading.ts";
import { type Build, PlanSchema } from "./schema.ts";
import { archiveWebPage } from "./web-archive.ts";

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
    await archiveWebPage(context.root, args.url, fetched);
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
  const { text: result } = await readArchiveRange(
    context.root,
    context.build.sources,
    name,
    args
  );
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
