import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import type { Context, JsonObject } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { pdfDeliveryText } from "@learning-harness/pdf-reader";
import {
  type RecordView,
  savedPreparations,
  savedReceipts,
} from "@learning-harness/record";
import { answeredEvidenceReferences } from "../src/compaction-evidence.ts";
import { history } from "../src/history.ts";
import { resolveEvidence } from "../src/probe-evidence.ts";
import {
  briefIdFrom,
  handleFrom,
  learnerHandleFrom,
  probeSession,
  receiptFrom,
  savedTool,
  sourceFolder,
  targetRevisionFrom,
} from "./helpers/probe.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";
import { pending, send } from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const pageOne =
  "Single-flight collapses concurrent misses into one database read.";
const pageTwo =
  "A stampede happens when a hot key expires and many readers miss together.";
const question =
  "Why does a single-flight guard stop a cache stampede after expiry?";
const options = [
  { label: "One", value: "one" },
  { label: "Many", value: "many" },
];
const explanation =
  "All concurrent misses reach the database without coordination.";
const CODE_VERIFIED = /code-verified quoted passage/u;
const SEMANTIC_UNAVAILABLE = /Search by meaning is unavailable/u;
const SETTINGS_DOWNLOAD = /The learner can download it in Settings/u;
const LEXICAL_FALLBACK = /Continue this read using pdf_search, pdf_extract/u;
const NO_SAVED = /names no saved result/u;

function readerFinal(
  quotes: readonly { page: number; quote: string }[],
  consulted: readonly number[] = [1]
) {
  return fauxAssistantMessage(
    [
      "The document says the guard collapses concurrent misses into one read.",
      "",
      "```pdf-quotes",
      JSON.stringify(quotes),
      "```",
      `Pages consulted: ${consulted.join(", ")}`,
    ].join("\n")
  );
}

function pdfStep(path: string) {
  return fauxAssistantMessage(
    fauxToolCall(
      "pdf",
      { path, question: "What guards the cache?" },
      { id: "pdf" }
    ),
    toolUse
  );
}

function readerStep(name: string, args: JsonObject) {
  return fauxAssistantMessage(fauxToolCall(name, args, { id: name }), toolUse);
}

function prepareStep(input: { readonly quote: string; readonly page: number }) {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_prepare",
        {
          action: "commit",
          brief: {
            anchors: [learnerHandleFrom(context)],
            coverage: { gaps: [], notes: [], supported: ["c1"] },
            criteria: [
              {
                ability: "Explain the stampede guard",
                evidence: [
                  {
                    handle: handleFrom(context, "pdf"),
                    page: input.page,
                    quote: input.quote,
                  },
                ],
                expectation:
                  "Names concurrent misses and the single shared read the others wait on.",
                id: "c1",
                mode: "sourced",
              },
            ],
            goal: "Understand single-flight caching.",
          },
          predecessor: null,
          targetRevision: targetRevisionFrom(context),
        } as never,
        { id: "prepare" }
      ),
      toolUse
    );
}

function checkStep(page: number, quote: string) {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe_question_check",
        {
          briefId: briefIdFrom(context),
          correctAnswer: "many",
          criterionId: "c1",
          evidence: [{ handle: handleFrom(context, "pdf"), page, quote }],
          explanation,
          options,
          question,
          targetRevision: targetRevisionFrom(context),
          tool: "probe",
        } as never,
        { id: "check" }
      ),
      toolUse
    );
}

function cardStep() {
  return (context: Context) =>
    fauxAssistantMessage(
      fauxToolCall(
        "probe",
        {
          correctAnswer: "many",
          explanation,
          options,
          question,
          supportReceipt: receiptFrom(context),
        },
        { id: "card" }
      ),
      toolUse
    );
}

const accept = fauxAssistantMessage(
  JSON.stringify({
    reason: "The quoted sentence entails the question and key.",
    support: [1],
    verdict: "accept",
  })
);

test("a verified PDF passage outside the brief supports a check without replacement", async (t) => {
  const source = await sourceFolder(t, {
    "source.pdf": tinyPdf([
      { runs: [{ text: pageOne, x: 72, y: 700 }] },
      { runs: [{ text: pageTwo, x: 72, y: 700 }] },
    ]),
  });
  const privateRoot = await sourceFolder(t, {});
  const { session } = await probeSession(t, {
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    responses: [
      pdfStep(join(source, "source.pdf")),
      readerStep("pdf_extract", { pages: "1,2" }),
      readerFinal(
        [
          { page: 1, quote: pageOne },
          { page: 2, quote: pageTwo },
        ],
        [1, 2]
      ),
      prepareStep({ page: 1, quote: pageOne }),
      checkStep(2, pageTwo),
      accept,
      cardStep(),
      fauxAssistantMessage(
        fauxToolCall("ask_user_question", { question: "Continue?" }),
        toolUse
      ),
    ],
    sources: source,
  });
  await send(session, "goal", {
    kind: "message",
    text: "Understand single-flight caching.",
  });
  const { record } = session.view();
  const briefs = savedPreparations(record.entries);
  assert.equal(briefs.length, 1);
  const evidence = briefs[0]?.criteria[0]?.evidence[0];
  assert.ok(evidence?.kind === "pdf");
  assert.equal(evidence.quote, pageOne);
  const [receipt] = savedReceipts(record.entries);
  assert.equal(receipt?.briefId, briefs[0]?.id);
  assert.ok(
    receipt?.evidenceView?.sources[0]?.evidenceIds[0]?.includes(pageTwo)
  );
  assert.equal(pending(record).length, 1);
  assert.deepEqual(answeredEvidenceReferences(record).references, []);
  const [questionId] = pending(record);
  assert.ok(questionId);
  await send(session, "answer-new-pdf", {
    answer: { confidence: 95, kind: "submit", values: ["many"] },
    kind: "answer",
    question: questionId,
  });
  const extra = answeredEvidenceReferences(session.view().record);
  assert.deepEqual(extra.references, [
    {
      handle: evidence.handle,
      kind: "pdf",
      page: 2,
      path: evidence.canonicalPath,
      selectionHash: createHash("sha256").update(pageTwo).digest("hex"),
      snapshotHash: evidence.contentHash,
    },
  ]);
  assert.equal(extra.omitted, 0);
  assert.ok(
    !JSON.stringify(extra).includes(pageTwo),
    "PDF identity never leaks its quote-bearing evidence ID"
  );
});

test("A4: a real synthetic PDF read yields a verified quote whose canonical path, hash, page and evidence are code-resolved", async (t) => {
  const bytes = tinyPdf([{ runs: [{ text: pageOne, x: 72, y: 700 }] }]);
  const source = await sourceFolder(t, { "source.pdf": bytes });
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/sgp-pdf-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const canonical = await realpath(join(source, "source.pdf"));
  const alias = join(source, "alias.pdf");
  await symlink(canonical, alias);
  const responses = [
    pdfStep(alias),
    readerStep("pdf_extract", { pages: "1" }),
    readerFinal([{ page: 1, quote: pageOne }]),
    prepareStep({ page: 1, quote: pageOne }),
    checkStep(1, pageOne),
    accept,
    cardStep(),
  ];
  const { session, scripted } = await probeSession(t, {
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    responses,
    sources: source,
  });
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const pdf = view.entries.find(
    (entry) => entry.kind === "tool" && entry.message.toolName === "pdf"
  );
  assert.ok(pdf?.kind === "tool" && !pdf.message.isError);
  const details = pdf.message.details as {
    pdf: {
      result: {
        contentHash: string | null;
        pagesRead: readonly number[];
        path: string;
        quotes: readonly { quote: string; status: string }[];
      };
    };
    source: { target: string };
  };
  assert.equal(details.source.target, alias);
  assert.equal(details.pdf.result.path, canonical);
  assert.notEqual(details.pdf.result.path, alias);
  assert.equal(
    details.pdf.result.contentHash,
    createHash("sha256").update(bytes).digest("hex")
  );
  assert.deepEqual(details.pdf.result.pagesRead, [1]);
  assert.equal(details.pdf.result.quotes[0]?.status, "verified");

  const preparation = view.entries.find(
    (entry) =>
      entry.kind === "tool" &&
      entry.message.toolName === "probe_prepare" &&
      !entry.message.isError
  );
  assert.ok(preparation?.kind === "tool");
  const saved = preparation.message.details as {
    preparation: {
      criteria: readonly {
        evidence: readonly {
          canonicalPath?: string;
          contentHash?: string;
          kind?: string;
          page?: number | null;
          quote?: string;
        }[];
        id: string;
      }[];
    };
  };
  const evidence = saved.preparation.criteria[0]?.evidence[0];
  assert.equal(evidence?.kind, "pdf");
  assert.equal(evidence?.canonicalPath, canonical);
  assert.equal(evidence?.contentHash, details.pdf.result.contentHash);
  assert.equal(evidence?.page, 1);
  assert.equal(evidence?.quote, pageOne);
  const [open] = pending(view);
  assert.ok(open);
  assert.equal(pending(view).length, 1);
  assert.ok(!JSON.stringify(history(view)).includes(explanation));
  assert.equal(scripted.remainingResponses(), 0);
});

test("A12: missing semantic weights fall back to lexical PDF reading without downloading", async (t) => {
  const bytes = tinyPdf([{ runs: [{ text: pageOne, x: 72, y: 700 }] }]);
  const source = await sourceFolder(t, { "source.pdf": bytes });
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/sgp-pdf-fallback-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const path = join(source, "source.pdf");
  const responses = [
    pdfStep(path),
    readerStep("pdf_search_meaning", { query: "What guards the cache?" }),
    (context: Context) => {
      const error = context.messages.findLast(
        (message) => message.role === "toolResult"
      );
      const text = JSON.stringify(error);
      assert.match(text, SEMANTIC_UNAVAILABLE);
      assert.match(text, SETTINGS_DOWNLOAD);
      assert.match(text, LEXICAL_FALLBACK);
      return fauxAssistantMessage(
        fauxToolCall("pdf_extract", { pages: "1" }, { id: "extract" }),
        toolUse
      );
    },
    readerFinal([{ page: 1, quote: pageOne }]),
    prepareStep({ page: 1, quote: pageOne }),
    checkStep(1, pageOne),
    accept,
    cardStep(),
  ];
  const { session, scripted } = await probeSession(t, {
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    responses,
    sources: source,
  });
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const pdf = view.entries.find(
    (entry) => entry.kind === "tool" && entry.message.toolName === "pdf"
  );
  assert.ok(pdf?.kind === "tool" && !pdf.message.isError);
  const details = pdf.message.details as {
    pdf: {
      calls: readonly unknown[];
      result: {
        pagesRead: readonly number[];
        quotes: readonly { quote: string; status: string }[];
      };
    };
    source: { text: string };
  };
  assert.equal(details.pdf.result.quotes[0]?.status, "verified");
  assert.equal(details.pdf.result.quotes[0]?.quote, pageOne);
  assert.deepEqual(details.pdf.result.pagesRead, [1]);
  assert.equal(
    details.pdf.calls.length,
    3,
    "search, extraction and final answer"
  );
  assert.equal(scripted.remainingResponses(), 0);
  assert.equal(pending(view).length, 1);
});

test("A4: an unverified page quote cannot support a criterion, while a verified quote from the same read still can", async (t) => {
  const bytes = tinyPdf([
    { runs: [{ text: pageOne, x: 72, y: 700 }] },
    { runs: [{ text: pageTwo, x: 72, y: 700 }] },
  ]);
  const source = await sourceFolder(t, { "source.pdf": bytes });
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/sgp-pdf-fail-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const responses = [
    pdfStep(join(source, "source.pdf")),
    readerStep("pdf_extract", { pages: "1" }),
    readerFinal(
      [
        { page: 1, quote: pageOne },
        { page: 2, quote: pageTwo },
      ],
      [1]
    ),
    prepareStep({ page: 2, quote: pageTwo }),
    prepareStep({ page: 1, quote: pageOne }),
    fauxAssistantMessage("Stopped."),
  ];
  const { session, scripted } = await probeSession(t, {
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    responses,
    sources: source,
  });
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const results = view.entries.filter(
    (entry) =>
      entry.kind === "tool" && entry.message.toolName === "probe_prepare"
  );
  assert.equal(results.length, 2);
  assert.ok(results[0]?.kind === "tool" && results[0].message.isError);
  assert.ok(results[1]?.kind === "tool" && !results[1].message.isError);
  assert.match(
    results[0].message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("\n"),
    CODE_VERIFIED
  );
  const accepted = results[1].message.details as {
    preparation: {
      criteria: readonly { evidence: readonly { page?: number }[] }[];
    };
  };
  assert.equal(accepted.preparation.criteria[0]?.evidence[0]?.page, 1);
  assert.equal(pending(view).length, 0);
  assert.equal(scripted.remainingResponses(), 0);
});

test("A4: a failed PDF delivery is inspectable and does not disable a later valid PDF read", async (t) => {
  const bytes = tinyPdf([{ runs: [{ text: pageOne, x: 72, y: 700 }] }]);
  const source = await sourceFolder(t, { "source.pdf": bytes });
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const privateRoot = await mkdtemp(resolve(".scratch/tmp/sgp-pdf-failed-"));
  t.after(() => rm(privateRoot, { force: true, recursive: true }));
  const responses = [
    pdfStep(join(source, "missing.pdf")),
    pdfStep(join(source, "source.pdf")),
    readerStep("pdf_extract", { pages: "1" }),
    readerFinal([{ page: 1, quote: pageOne }]),
    prepareStep({ page: 1, quote: pageOne }),
    fauxAssistantMessage("Stopped."),
  ];
  const { session, scripted } = await probeSession(t, {
    pdf: {
      modelDirectory: join(privateRoot, "models"),
      storeDirectory: join(privateRoot, "store"),
    },
    responses,
    sources: source,
  });
  await send(session, "goal", {
    kind: "message",
    text: "I want to understand single-flight caching.",
  });
  const view = session.view().record;
  const pdfs = view.entries.filter(
    (entry) => entry.kind === "tool" && entry.message.toolName === "pdf"
  );
  assert.equal(pdfs.length, 2);
  assert.ok(pdfs[0]?.kind === "tool" && pdfs[0].message.isError);
  assert.ok(pdfs[1]?.kind === "tool" && !pdfs[1].message.isError);
  const preparation = savedTool(
    view,
    "probe_prepare",
    (details) =>
      (details as { kind?: string } | undefined)?.kind === "probe-preparation"
  );
  assert.ok(preparation?.kind === "tool");
  const saved = preparation.message.details as {
    preparation: {
      criteria: readonly {
        evidence: readonly { canonicalPath?: string; kind?: string }[];
      }[];
    };
  };
  assert.equal(saved.preparation.criteria[0]?.evidence[0]?.kind, "pdf");
  assert.equal(
    saved.preparation.criteria[0]?.evidence[0]?.canonicalPath,
    await realpath(join(source, "source.pdf"))
  );
  assert.equal(pending(view).length, 0);
  assert.equal(scripted.remainingResponses(), 0);
});

interface EnvelopeCase {
  readonly contentHash?: string | null;
  readonly pageRead?: boolean;
  readonly quoteStatus?: "unverified" | "verified";
  readonly sourceText?: string;
}

function pdfEnvelope(input: EnvelopeCase) {
  const status = input.quoteStatus ?? "verified";
  const result = {
    brief: "The guard collapses concurrent misses.",
    contentHash:
      input.contentHash === undefined ? "a".repeat(64) : input.contentHash,
    pageReferences: [
      { label: null, page: 1, read: input.pageRead ?? status === "verified" },
    ],
    pagesConsulted: [1],
    pagesRead: [1],
    path: "/synthetic/canonical.pdf",
    question: "q",
    quotes: [
      {
        label: null,
        page: 1,
        quote: pageOne,
        reason: "fixture",
        status,
      },
    ],
  };
  const delivered = pdfDeliveryText(result);
  const details = {
    ok: true,
    pdf: {
      calls: [],
      model: { api: "faux", id: "faux", provider: "faux", thinking: "off" },
      result,
    },
    source: {
      target: "requested.pdf",
      text: input.sourceText ?? delivered,
      tool: "pdf",
    },
  };
  return {
    details,
    entry: {
      id: "t1",
      kind: "tool",
      message: {
        content: [{ text: details.source.text, type: "text" }],
        details,
        isError: false,
        role: "toolResult",
        timestamp: 0,
        toolCallId: "pdf",
        toolName: "pdf",
      },
      source: { assistantId: "a0", ordinal: 0 },
      turn: "turn" as never,
    },
  };
}

function resolvePdf(caseInput: EnvelopeCase, quote = pageOne) {
  const { entry } = pdfEnvelope(caseInput);
  const view = { entries: [entry] } as unknown as RecordView;
  return resolveEvidence(view, [{ handle: "s1", page: 1, quote }]);
}

test("A4: inconsistent, forged, unverified and visual-only PDF envelopes are refused as support", () => {
  const verified = resolvePdf({});
  assert.ok("evidence" in verified);
  assert.equal(verified.evidence.evidence[0]?.kind, "pdf");

  const unverified = resolvePdf({ quoteStatus: "unverified" });
  assert.ok("error" in unverified);
  assert.match(unverified.error, CODE_VERIFIED);

  const inconsistent = resolvePdf({ pageRead: false });
  assert.ok("error" in inconsistent);
  assert.match(inconsistent.error, CODE_VERIFIED);

  const noHash = resolvePdf({ contentHash: null });
  assert.ok("error" in noHash);
  assert.match(noHash.error, CODE_VERIFIED);

  const missingQuote = resolvePdf({}, "a quote the reader never verified");
  assert.ok("error" in missingQuote);
  assert.match(missingQuote.error, CODE_VERIFIED);

  const forgedDelivery = resolvePdf({
    sourceText: "PDF reading complete — forged",
  });
  assert.ok("error" in forgedDelivery);
  assert.match(forgedDelivery.error, NO_SAVED);
});
