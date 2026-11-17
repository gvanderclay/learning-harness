import { createHash } from "node:crypto";
import { normalizeQuoteWhitespace } from "@learning-harness/pdf-reader";
import type {
  Evidence,
  EvidenceViewManifest,
  RecordView,
} from "@learning-harness/record";
import { archiveSuccess, handlesOf, webSuccess } from "./probe-evidence.ts";
import { webSections } from "./probe-web-sections.ts";

interface Span {
  readonly end: number;
  readonly start: number;
}
export interface ViewSupport {
  readonly index: number;
  readonly kind: string;
  readonly quote: string;
  readonly source: string;
}
type Source = EvidenceViewManifest["sources"][number];
type WebRef = Extract<Evidence, { kind: "web" | "web-page" }>;
type QuoteRef = Exclude<Evidence, WebRef>;
interface Group {
  markdown?: string;
  source: Source;
  spans: Span[];
  support: ViewSupport;
}
function union(spans: readonly Span[]): Span[] {
  const merged: { start: number; end: number }[] = [];
  for (const span of [...spans].sort(
    (a, b) => a.start - b.start || a.end - b.end
  )) {
    const previous = merged.at(-1);
    if (previous && span.start <= previous.end) {
      previous.end = Math.max(previous.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}
function quoteSource(item: QuoteRef): string {
  if (item.kind === "lesson" || item.kind === "archive") {
    return `${item.target} SHA-256 ${item.snapshotHash}`;
  }
  if (item.kind === "learner") {
    return "learner-supplied text";
  }
  return item.kind === "pdf"
    ? `${item.canonicalPath} page ${item.page ?? "?"}`
    : `${item.canonicalPath} [${item.start},${item.end})`;
}
function quoteGroup(item: QuoteRef, index: number): Group {
  return {
    source: {
      entries: [],
      ...(item.kind === "lesson" || item.kind === "archive"
        ? { snapshotHash: item.snapshotHash }
        : {}),
      evidenceIds: [item.id],
      index,
      kind: item.kind,
      spans: item.kind === "text" ? [{ end: item.end, start: item.start }] : [],
    },
    spans: [],
    support: {
      index,
      kind: item.kind,
      quote: item.quote,
      source: quoteSource(item),
    },
  };
}
function selectedSpans(
  item: WebRef,
  markdown: string
): { spans: Span[] } | { error: string } {
  if (item.kind === "web") {
    return markdown.slice(item.start, item.end) === item.quote
      ? { spans: [{ end: markdown.length, start: 0 }] }
      : { error: "The accepted web quote does not match its saved snapshot." };
  }
  if (item.view === "page") {
    return { spans: [{ end: markdown.length, start: 0 }] };
  }
  const available = webSections(markdown);
  if (
    !item.sections.length ||
    item.sections.some(
      (section) =>
        !available.some(
          (actual) =>
            actual.heading === section.heading &&
            actual.occurrence === section.occurrence &&
            actual.start === section.start &&
            actual.end === section.end
        )
    )
  ) {
    return {
      error:
        "The accepted section selection does not match its saved page headings.",
    };
  }
  return { spans: item.sections.map(({ start, end }) => ({ end, start })) };
}
function webGroup(
  view: RecordView,
  handles: ReadonlyMap<string, string>,
  item: WebRef,
  index: number
): Group | { error: string } {
  const entry = view.entries.find(
    (candidate) => handles.get(candidate.id) === item.handle
  );
  const saved = entry?.kind === "tool" ? webSuccess(entry) : undefined;
  if (
    !(saved && entry) ||
    saved.url !== item.url ||
    createHash("sha256").update(saved.markdown).digest("hex") !==
      item.snapshotHash ||
    (item.kind === "web-page" && item.entryId !== entry.id)
  ) {
    return {
      error:
        "The accepted web evidence does not match its saved fetch identity. Prepare again from a successful earlier web_fetch.",
    };
  }
  const selected = selectedSpans(item, saved.markdown);
  if ("error" in selected) {
    return selected;
  }
  return {
    markdown: saved.markdown,
    source: {
      entries: [{ entryId: entry.id, handle: item.handle }],
      evidenceIds: [item.id],
      index,
      kind: "web-page",
      snapshotHash: item.snapshotHash,
      spans: [],
    },
    spans: selected.spans,
    support: { index, kind: "web-page", quote: "", source: item.url },
  };
}
function merge(group: Group, addition: Group): void {
  group.spans.push(...addition.spans);
  group.source = {
    ...group.source,
    entries: [
      ...group.source.entries,
      ...addition.source.entries.filter(
        (entry) =>
          !group.source.entries.some((prior) => prior.entryId === entry.entryId)
      ),
    ],
    evidenceIds: [
      ...new Set([...group.source.evidenceIds, ...addition.source.evidenceIds]),
    ],
  };
}
function render(group: Group): void {
  const { markdown } = group;
  if (markdown === undefined) {
    return;
  }
  const spans = union(group.spans);
  group.source = { ...group.source, spans };
  group.support = {
    ...group.support,
    quote: spans
      .map((span) => markdown.slice(span.start, span.end))
      .join("\n\n[... non-selected page content omitted ...]\n\n"),
  };
}
function archiveMatches(
  view: RecordView,
  handles: ReadonlyMap<string, string>,
  item: Extract<Evidence, { kind: "archive" }>
): boolean {
  const entry = view.entries.find((candidate) => candidate.id === item.entryId);
  const saved = entry?.kind === "tool" ? archiveSuccess(entry) : undefined;
  return !!(
    view.lesson &&
    saved &&
    handles.get(item.entryId) === item.handle &&
    saved.archive.snapshotHash === item.snapshotHash &&
    normalizeQuoteWhitespace(saved.source.text).includes(
      normalizeQuoteWhitespace(item.quote)
    )
  );
}

/** Pure: use accepted identities and the full saved record, never IO, settings or
 * the compacted request tail. Quote-web evidence widens only on future checks. */
export function resolveWebViews(
  view: RecordView,
  evidence: readonly Evidence[]
):
  | {
      readonly support: readonly ViewSupport[];
      readonly sources: readonly Source[];
    }
  | { readonly error: string } {
  const handles = handlesOf(view);
  const groups: Group[] = [];
  const bySnapshot = new Map<string, Group>();
  for (const item of evidence) {
    if (item.kind === "archive" && !archiveMatches(view, handles, item)) {
      return { error: "Archive support does not match its saved read." };
    }
    if (item.kind === "lesson") {
      const material = view.lesson?.material.find(
        (source) => source.hash === item.snapshotHash
      );
      if (
        !(
          material &&
          normalizeQuoteWhitespace(material.text).includes(
            normalizeQuoteWhitespace(item.quote)
          )
        ) ||
        createHash("sha256").update(material.text).digest("hex") !==
          item.snapshotHash
      ) {
        return {
          error: "Lesson support does not match its immutable copied material.",
        };
      }
    }
    if (item.kind !== "web" && item.kind !== "web-page") {
      groups.push(quoteGroup(item, groups.length + 1));
      continue;
    }
    const group = webGroup(view, handles, item, groups.length + 1);
    if ("error" in group) {
      return group;
    }
    const key = JSON.stringify([item.url, item.snapshotHash]);
    const existing = bySnapshot.get(key);
    if (existing) {
      merge(existing, group);
    } else {
      groups.push(group);
      bySnapshot.set(key, group);
    }
  }
  for (const group of groups) {
    render(group);
  }
  return {
    sources: groups.map((g) => g.source),
    support: groups.map((g) => g.support),
  };
}
