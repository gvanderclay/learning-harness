import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { type Static, Type } from "typebox";
import type { Build } from "./schema.ts";
import { sha256 } from "./storage.ts";
import { headingsOf } from "./units.ts";

const range = Type.Object(
  { end: Type.Integer({ minimum: 1 }), start: Type.Integer({ minimum: 1 }) },
  { additionalProperties: false }
);
const shared = {
  kind: Type.Union([
    Type.Literal("level-setting-body"),
    Type.Literal("named-book-or-course"),
  ]),
  location: Type.Optional(
    Type.String({
      description:
        "Optional note, not a substitute for pages, lines or heading.",
    })
  ),
  path: Type.String({ minLength: 1 }),
};
export const ReferenceSchema = Type.Union([
  Type.Object(
    {
      ...shared,
      heading: Type.String({
        description:
          "A heading copied exactly from the saved page; the app rejects one that page does not contain.",
        minLength: 1,
      }),
      source: Type.Literal(""),
    },
    { additionalProperties: false }
  ),
  Type.Object(
    { ...shared, pages: range, source: Type.String({ minLength: 1 }) },
    { additionalProperties: false }
  ),
  Type.Object(
    { ...shared, lines: range, source: Type.String({ minLength: 1 }) },
    { additionalProperties: false }
  ),
]);
export const DeliveredRangeSchema = Type.Object(
  {
    end: Type.Integer({ minimum: 1 }),
    kind: Type.Union([Type.Literal("pdf"), Type.Literal("text")]),
    path: Type.String(),
    source: Type.String(),
    start: Type.Integer({ minimum: 1 }),
  },
  { additionalProperties: false }
);
export type Reference = Static<typeof ReferenceSchema>;
export type DeliveredRange = Static<typeof DeliveredRangeSchema>;
interface ReferenceInventory {
  reads: DeliveredRange[];
  sources: {
    id: string;
    files: { path: string; kind: string; lines: number }[];
  }[];
  units: { source: string; path: string; end: number }[];
}
const WEB_METADATA = /^[a-f0-9]{64}\.json$/u;
/** How many of a saved page's headings a rejection lists before counting the rest. */
export const WEB_HEADINGS_SHOWN = 20;
/** Every saved page this build opened, read from the shared archive. Pages opened
 * in an earlier approval round stay resolvable in a later one. */
export async function openedWeb(
  root: string,
  build: Pick<Build, "opened">
): Promise<Map<string, string>> {
  const pages = new Map<string, string>();
  let names: string[];
  try {
    names = await readdir(join(root, "archive/web"));
  } catch (error) {
    // No saved page means no page resolves; each web reference says so itself.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return pages;
    }
    throw error;
  }
  for (const name of names) {
    if (!WEB_METADATA.test(name)) {
      continue;
    }
    const meta: unknown = JSON.parse(
      await readFile(join(root, "archive/web", name), "utf8")
    );
    if (
      !meta ||
      typeof meta !== "object" ||
      !("hash" in meta) ||
      !("url" in meta) ||
      !("requestedUrl" in meta) ||
      "found" in meta ||
      typeof meta.hash !== "string" ||
      typeof meta.url !== "string" ||
      typeof meta.requestedUrl !== "string" ||
      name !== `${meta.hash}.json`
    ) {
      continue;
    }
    const body = await readFile(
      join(root, "archive/web", `${meta.hash}.md`),
      "utf8"
    );
    if (sha256(`${meta.url}\n${body}`) !== meta.hash) {
      continue;
    }
    for (const url of [meta.url, meta.requestedUrl]) {
      if (build.opened.includes(url)) {
        pages.set(url, body);
      }
    }
  }
  return pages;
}
function listed(titles: string[]): string {
  if (!titles.length) {
    return "none";
  }
  const shown = titles.slice(0, WEB_HEADINGS_SHOWN);
  const omitted = titles.length - shown.length;
  return `${shown.map((title) => JSON.stringify(title)).join(", ")}${omitted ? ` and ${omitted} more not listed` : ""}`;
}
/** The one heading rule: a web reference resolves only against the saved page's
 * own headings. Plan validation and the final check both call this. */
export function webReferenceProblems(
  ref: Reference,
  pages: ReadonlyMap<string, string>
): string[] {
  const body = pages.get(ref.path);
  if (!body?.trim()) {
    return [`Opened page is not saved or contains no text: ${ref.path}`];
  }
  const heading = "heading" in ref ? ref.heading : "";
  const titles = headingsOf(body).map((entry) => entry.title);
  if (heading && titles.includes(heading)) {
    return [];
  }
  return [
    `Heading does not resolve in opened page: ${ref.path} — ${JSON.stringify(heading)}. Headings on that saved page: ${listed(titles)}. Copy one exactly.`,
  ];
}
/** Reusable by later lesson stages: local support must exist and have actually
 * been delivered, including unions of adjacent reads across approval rounds.
 * Web support must have been opened and its heading must be on the saved page. */
export function referenceProblems(
  ref: Reference,
  inventory: ReferenceInventory,
  opened: ReadonlySet<string>,
  pages: ReadonlyMap<string, string>
): string[] {
  if (!ref.source) {
    return opened.has(ref.path)
      ? webReferenceProblems(ref, pages)
      : [`Web reference not opened and saved in this build: ${ref.path}`];
  }
  const file = inventory.sources
    .find((s) => s.id === ref.source)
    ?.files.find((f) => f.path === ref.path);
  let span: { start: number; end: number } | undefined;
  if ("pages" in ref) {
    span = ref.pages;
  }
  if ("lines" in ref) {
    span = ref.lines;
  }
  const kind = "pages" in ref ? "pdf" : "text";
  const limit =
    kind === "text"
      ? (file?.lines ?? 0)
      : Math.max(
          0,
          ...inventory.units
            .filter((u) => u.source === ref.source && u.path === ref.path)
            .map((u) => u.end)
        );
  if (
    !file ||
    file.kind !== kind ||
    !span ||
    span.end < span.start ||
    span.end > limit
  ) {
    return [`Reference has nonexistent or invalid pages/lines: ${ref.path}`];
  }
  let next = span.start;
  for (const read of inventory.reads
    .filter(
      (r) => r.source === ref.source && r.path === ref.path && r.kind === kind
    )
    .sort((a, b) => a.start - b.start)) {
    if (read.start <= next && read.end >= next) {
      next = read.end + 1;
    }
  }
  return next > span.end
    ? []
    : [
        `Reference pages/lines not opened in this build: ${ref.path} ${span.start}-${span.end}`,
      ];
}
