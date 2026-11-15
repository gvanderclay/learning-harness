import { createHash } from "node:crypto";
import {
  currentPreparation,
  currentTarget,
  diagnosticAnswers,
  type Evidence,
  type RecordView,
} from "@learning-harness/record";
import {
  type EvidenceRefInput,
  handlesOf,
  resolveEvidence,
  webSuccess,
} from "./probe-evidence.ts";
import { webSections } from "./probe-web-sections.ts";

// Extra support is a bounded index, not a second copy of the source corpus.
const MAX_REFERENCES = 24;
const MAX_BYTES = 8192;
const TEXT_ID = /^text:(?<handle>s\d+):(?<start>\d+)-(?<end>\d+):[a-f\d]{64}$/u;
const WEB_ID = /^web:(?<handle>w\d+):(?<start>\d+)-(?<end>\d+):[a-f\d]{64}$/u;
const PAGE_ID = /^web-page:(?<handle>w\d+):[a-f\d]{64}:(?<spans>.+)$/u;
const PDF_ID = /^pdf:(?<handle>s\d+):[^:]+:(?<page>\d+):(?<quote>[\s\S]+)$/u;

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function spanPairs(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function savedSource(view: RecordView, handle: string) {
  const handles = handlesOf(view);
  return view.entries.find((entry) => handles.get(entry.id) === handle);
}

function webRef(view: RecordView, id: string): EvidenceRefInput | undefined {
  const web = WEB_ID.exec(id)?.groups;
  const page = PAGE_ID.exec(id)?.groups;
  const handle = (web ?? page)?.handle;
  if (!handle) {
    return;
  }
  const entry = savedSource(view, handle);
  const saved = entry?.kind === "tool" ? webSuccess(entry) : undefined;
  if (!saved) {
    return;
  }
  if (web) {
    return {
      handle,
      quote: saved.markdown.slice(Number(web.start), Number(web.end)),
    };
  }
  // Span pairs and headings both come from saved server evidence, not a call.
  const spans = spanPairs(page?.spans ?? "null");
  if (!Array.isArray(spans)) {
    return;
  }
  const sections = webSections(saved.markdown).filter((section) =>
    spans.some(
      (span: unknown) =>
        Array.isArray(span) &&
        span[0] === section.start &&
        span[1] === section.end
    )
  );
  return spans.length
    ? { handle, headings: sections, view: "sections" }
    : { handle, view: "page" };
}

/** Reconstruct only server-attested identities, then round-trip through the saved
 * evidence resolver. Never use model-authored check arguments as reference data. */
function attestedEvidence(view: RecordView, id: string): Evidence | undefined {
  const text = TEXT_ID.exec(id)?.groups;
  const pdf = PDF_ID.exec(id)?.groups;
  let ref: EvidenceRefInput | undefined;
  if (text?.handle) {
    ref = {
      end: Number(text.end),
      handle: text.handle,
      start: Number(text.start),
    };
  } else if (pdf?.handle && pdf.quote) {
    ref = { handle: pdf.handle, page: Number(pdf.page), quote: pdf.quote };
  } else {
    ref = webRef(view, id);
  }
  if (!ref) {
    return;
  }
  const resolved = resolveEvidence(view, [ref]);
  return "evidence" in resolved
    ? resolved.evidence.evidence.find((item) => item.id === id)
    : undefined;
}

function reference(view: RecordView, evidence: Evidence) {
  const common = {
    handle: evidence.handle,
    kind: evidence.kind,
  };
  if (evidence.kind === "text") {
    const entry = savedSource(view, evidence.handle);
    const details =
      entry?.kind === "tool"
        ? (entry.message.details as {
            provenance: { body: { start: number }; lineStart: number };
            source: { text: string };
          })
        : undefined;
    if (!details) {
      return;
    }
    const lineStart =
      details.provenance.lineStart +
      details.source.text
        .slice(details.provenance.body.start, evidence.start)
        .split("\n").length -
      1;
    return {
      ...common,
      end: evidence.end,
      lineEnd:
        lineStart +
        evidence.quote.split("\n").length -
        1 -
        Number(evidence.quote.endsWith("\n")),
      lineStart,
      path: evidence.canonicalPath,
      snapshotHash: evidence.snapshotHash,
      start: evidence.start,
    };
  }
  if (evidence.kind === "pdf") {
    return {
      ...common,
      page: evidence.page,
      path: evidence.canonicalPath,
      selectionHash: digest(evidence.quote),
      snapshotHash: evidence.contentHash,
    };
  }
  if (evidence.kind === "web" || evidence.kind === "web-page") {
    // saved-web-pages-v1 widens legacy quote references to the full saved page.
    return {
      handle: evidence.handle,
      headings:
        evidence.kind === "web-page"
          ? evidence.sections.map(({ heading, occurrence }) => ({
              heading,
              occurrence,
            }))
          : [],
      kind: "web-page" as const,
      snapshotHash: evidence.snapshotHash,
      url: evidence.url,
      view: evidence.kind === "web-page" ? evidence.view : "page",
    };
  }
}

function answeredIds(view: RecordView) {
  const preparation = currentPreparation(view.entries);
  const target = currentTarget(view.entries);
  const listed = new Set(
    preparation?.criteria.flatMap((criterion) =>
      criterion.evidence.map((item) => item.id)
    )
  );
  const ids = new Set<string>();
  let unavailableChecks = 0;
  for (const diagnostic of diagnosticAnswers(view.entries).reverse()) {
    const { receipt } = diagnostic;
    if (
      !diagnostic.answer ||
      receipt?.briefId !== preparation?.id ||
      receipt?.targetRevision !== target.revision
    ) {
      continue;
    }
    if (!receipt.evidenceView) {
      unavailableChecks += 1;
      continue;
    }
    for (const source of receipt.evidenceView.sources) {
      for (const id of source.evidenceIds) {
        if (!listed.has(id)) {
          ids.add(id);
        }
      }
    }
  }
  return { ids, unavailableChecks };
}

/** Extra references used by accepted checks for answered diagnostics on the
 * current target/brief. Historical receipts without a manifest stay unmodified. */
export function answeredEvidenceReferences(view: RecordView) {
  const { ids, unavailableChecks } = answeredIds(view);
  const references: NonNullable<ReturnType<typeof reference>>[] = [];
  const seen = new Set<string>();
  let omitted = 0;
  for (const id of ids) {
    const evidence = attestedEvidence(view, id);
    const item = evidence ? reference(view, evidence) : undefined;
    if (!item) {
      omitted += 1;
      continue;
    }
    const { handle: _handle, ...identity } = item;
    const key = JSON.stringify(identity);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (
      references.length >= MAX_REFERENCES ||
      Buffer.byteLength(JSON.stringify([...references, item]), "utf8") >
        MAX_BYTES
    ) {
      omitted += 1;
      continue;
    }
    references.push(item);
  }
  return { omitted, references, unavailableChecks };
}
