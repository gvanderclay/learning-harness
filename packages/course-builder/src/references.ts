import { type Static, Type } from "typebox";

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
      heading: Type.String({ minLength: 1 }),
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
/** Reusable by later lesson stages: local support must exist and have actually
 * been delivered, including unions of adjacent reads across approval rounds. */
export function referenceProblems(
  ref: Reference,
  inventory: ReferenceInventory,
  opened: ReadonlySet<string>
): string[] {
  if (!ref.source) {
    return opened.has(ref.path)
      ? []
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
