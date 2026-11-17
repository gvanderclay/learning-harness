// Hand-rolled reader loop copied/adapted from LearnHarness 713377f
// src/agent/subagents/pdf-reader.ts:137-453 (AGPL-3.0).
// Book/access/runtime adaptations are enumerated in docs/spec.md §11.
import { randomUUID } from "node:crypto";
import {
  type AssistantMessage,
  type Message,
  normalizeContext,
  type Tool,
  type ToolResultMessage,
  type Usage,
} from "@earendil-works/pi-ai";
import {
  completeAssistant,
  type ModelRuntime,
  providerErrorMessage,
} from "@learning-harness/models";
import type { PdfSemanticSearch } from "@learning-harness/pdf-search";
import {
  PdfChangedError,
  type PdfEvidence,
  type PdfLibrary,
  parsePageSpec,
  type SourceAccess,
  SourceAccessError,
} from "@learning-harness/sources";
import { Value } from "typebox/value";
import { processImage } from "./image-processing/index.ts";
import type { ProcessImageResult } from "./image-processing/types.ts";
import { readerInstructions } from "./instructions.ts";
import { type CheckedPdfQuote, checkPdfQuotes } from "./quotes.ts";
import { createPdfTools } from "./tools.ts";

// biome-ignore lint/performance/noBarrelFile: root-only public package API for the shared provider-safe image boundary.
export { processImage } from "./image-processing/index.ts";
export { normalizeQuoteWhitespace } from "./quotes.ts";

export interface PdfReaderInput {
  readonly path: string;
  readonly question: string;
}
export interface PdfPageReference {
  readonly label: string | null;
  readonly page: number;
  readonly read: boolean;
}
export interface PdfReaderResult {
  readonly brief: string;
  readonly contentHash: string | null;
  readonly pageReferences: PdfPageReference[];
  readonly pagesConsulted: number[];
  readonly pagesRead: number[];
  readonly path: string;
  readonly question: string;
  readonly quotes: CheckedPdfQuote[];
}
export interface PdfReaderOptions {
  readonly abortSignal?: AbortSignal;
  readonly access: SourceAccess;
  readonly library: PdfLibrary;
  readonly onActivity?: (line: string) => void;
  readonly onUsage?: (usage: Usage) => void;
  /** Required same session runtime, including its auth/options stream wrapper. */
  readonly runtime: ModelRuntime;
  /** Borrowed caller-owned service. Never disposed by one reader run. */
  readonly semantic: Pick<PdfSemanticSearch, "search">;
}
const PDF_FAILURE = /^PDF failed:/iu;
// Only the known copied line prefix is formatting, not source evidence.
const SEARCH_LINE_PREFIX = /^(?:>>> | {4})/gmu;
const MAX_ITERATIONS = 14;
const RENDER_BATCH_CAP = 6;
const EXTRACT_CAP = 24_000;
const UNREAD_FINISH_MESSAGE =
  "You finished without consulting any page of the PDF — your brief would be invention, not reading. Extract or render the relevant pages first, then write the brief from what you actually saw.";
const sorted = (pages: ReadonlySet<number>) => [...pages].sort((a, b) => a - b);
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

function throwCancellation(error: unknown, signal?: AbortSignal): void {
  signal?.throwIfAborted();
  if (error instanceof Error && error.name === "AbortError") {
    throw error;
  }
}
function toolText(
  toolCallId: string,
  toolName: string,
  value: string
): ToolResultMessage {
  return {
    content: [{ text: value, type: "text" }],
    isError: value.startsWith("ERROR:"),
    role: "toolResult",
    timestamp: Date.now(),
    toolCallId,
    toolName,
  };
}
function pageName(page: number, label: string | null): string {
  return `Page ${page}${label === null ? "" : ` (printed label ${JSON.stringify(label)})`}`;
}
function labelFor(document: PdfEvidence, page: number) {
  return document.pages[page - 1]?.label ?? null;
}

/** Synchronous task lifecycle (await to completion), no queue/job/history or provider factory.
 * The private source snapshot is code data, never wholesale model input. */
export async function runPdfReader(
  input: PdfReaderInput,
  opts: PdfReaderOptions
): Promise<PdfReaderResult> {
  const signal = opts.abortSignal;
  signal?.throwIfAborted();
  let pdfPath = input.path;
  let document: PdfEvidence | undefined;
  const consulted = new Set<number>();
  const read = new Set<number>();
  const result = (
    brief: string,
    quotes: CheckedPdfQuote[] = []
  ): PdfReaderResult => ({
    brief,
    contentHash: document?.contentHash ?? null,
    pageReferences: sorted(consulted).map((page) => ({
      label: document ? labelFor(document, page) : null,
      page,
      read: read.has(page),
    })),
    pagesConsulted: sorted(consulted),
    pagesRead: sorted(read),
    path: pdfPath,
    question: input.question,
    quotes,
  });
  // Policy → regular/nonempty → parse/read/hash, BEFORE any model or semantic request.
  try {
    pdfPath = await opts.library.resolvePath(input.path, opts.access, signal);
    document = await opts.library.evidence(input.path, opts.access, signal);
    pdfPath = document.path;
    signal?.throwIfAborted();
  } catch (error) {
    throwCancellation(error, signal);
    return result(`PDF failed: ${errorText(error)}`);
  }
  const hash = document.contentHash;
  const ensure = async () => {
    signal?.throwIfAborted();
    const current = await opts.library.evidence(
      input.path,
      opts.access,
      signal,
      hash
    );
    signal?.throwIfAborted();
    return current;
  };
  const vision = opts.runtime.model.input.includes("image");
  const tools = createPdfTools(vision);
  const declarations = Object.values(tools);
  const sessionId = randomUUID();
  const prompt = [
    `PDF path: ${pdfPath}`,
    `Question (what the teacher needs from this document): ${input.question || "(no question — give a structural overview)"}`,
    "",
    "Read the document per your doctrine, then produce your final brief in the required format.",
  ].join("\n");
  let messages: Message[] = [
    { content: prompt, role: "user", timestamp: Date.now() },
  ];
  let nudged = false;
  try {
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
      await ensure();
      const reply = await streamOnce(
        opts.runtime,
        readerInstructions(vision),
        messages,
        declarations,
        sessionId,
        signal,
        opts.onUsage,
        ensure
      );
      signal?.throwIfAborted();
      messages = [...messages, reply];
      const calls = reply.content.filter((c) => c.type === "toolCall");
      if (!calls.length) {
        const finalText = reply.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("")
          .trim();
        // Fresh policy/content gate also covers quote checks and a final response after revocation.
        document = await ensure();
        if (!consulted.size) {
          if (!nudged) {
            nudged = true;
            messages = [
              ...messages,
              {
                content: UNREAD_FINISH_MESSAGE,
                role: "user",
                timestamp: Date.now(),
              },
            ];
            continue;
          }
          return result(
            "PDF failed: the reader finished without consulting any page."
          );
        }
        const checked = checkPdfQuotes(finalText, document.pages, consulted);
        return result(
          [
            checked.prose || "(no brief text)",
            checked.section,
            `Pages consulted: ${sorted(consulted).join(", ")}`,
          ].join("\n\n"),
          checked.quotes
        );
      }
      const toolResults: ToolResultMessage[] = [];
      const renderedImages: { page: number; image: ProcessImageResult }[] = [];
      // No evidence is committed until this whole batch enters the transcript.
      // Each operation is accepted only after its own post-tool source check.
      const batchRead = new Set<number>();
      const batchConsulted = new Set<number>();
      for (const call of calls) {
        // Outside recoverable tool catch: revoked/missing/changed sources stop this run.
        document = await ensure();
        const operationRead = new Set<number>();
        const operationConsulted = new Set<number>();
        const operationImages: { page: number; image: ProcessImageResult }[] =
          [];
        try {
          if (call.name === "pdf_render" && !vision) {
            throw new Error(
              "pdf_render is unavailable for this text-only model."
            );
          }
          const declaration = Object.hasOwn(tools, call.name)
            ? tools[call.name]
            : undefined;
          if (!declaration) {
            throw new Error(`unknown tool "${call.name}"`);
          }
          if (
            call.argumentsError ||
            !Value.Check(declaration.parameters, call.arguments)
          ) {
            throw new Error(
              `Invalid arguments for ${call.name}; follow its parameter schema.`
            );
          }
          const args = call.arguments as Record<string, unknown>;
          let body: string;
          if (call.name === "pdf_info") {
            opts.onActivity?.("pdf_info: triaging");
            body = infoText(document);
          } else if (call.name === "pdf_outline") {
            opts.onActivity?.("pdf_outline: navigating");
            body = outlineText(
              document,
              args.offset as number | undefined,
              args.limit as number | undefined
            );
          } else if (call.name === "pdf_extract") {
            const spec = String(args.pages ?? "all");
            opts.onActivity?.(`pdf_extract: ${spec}`);
            const extracted = extractText(document, spec);
            body = extracted.text;
            for (const p of extracted.pages) {
              operationConsulted.add(p);
              operationRead.add(p);
            }
          } else if (call.name === "pdf_search") {
            const query = String(args.query ?? "");
            opts.onActivity?.(`pdf_search: "${query}"`);
            const { hits } = await opts.library.search(
              input.path,
              opts.access,
              query,
              {
                contextLines: (args.context_lines as number | undefined) ?? 3,
                literal: (args.literal as boolean | undefined) ?? false,
              },
              signal,
              hash
            );
            const visible = hits.slice(0, 40);
            body =
              visible.length === 0
                ? "No hits."
                : visible
                    .map(
                      (h) =>
                        `=== ${pageName(h.page, h.label)}, line ${h.line} ===\n${h.context}`
                    )
                    .join("\n") +
                  (hits.length > visible.length
                    ? `\n\n[${hits.length - visible.length} more hits — narrow the query.]`
                    : "");
            for (const h of visible) {
              if (h.context.replace(SEARCH_LINE_PREFIX, "").trim()) {
                operationConsulted.add(h.page);
              }
            }
          } else if (call.name === "pdf_search_meaning") {
            const query = String(args.query);
            opts.onActivity?.(`pdf_search_meaning: "${query}"`);
            const found = await opts.semantic.search(
              input.path,
              opts.access,
              query,
              (args.top_k as number | undefined) ?? 5,
              signal,
              hash
            );
            if (found.contentHash !== hash) {
              throw new PdfChangedError();
            }
            const visible = found.hits.slice(
              0,
              (args.top_k as number | undefined) ?? 5
            );
            body = [
              ...(found.notice ? [found.notice] : []),
              ...visible.map(
                (h) =>
                  `=== PDF pages ${h.firstPage}-${h.lastPage}, score ${h.score} ===\nLabels: ${JSON.stringify(h.labels)}\n${h.text}`
              ),
              ...(visible.length ? [] : ["No hits."]),
            ].join("\n");
            // Passages span empty intervening pages. Those contribute no text, so aren't evidence.
            for (const hit of visible) {
              for (const p of document.pages) {
                if (
                  p.number >= hit.firstPage &&
                  p.number <= hit.lastPage &&
                  p.rawText.trim()
                ) {
                  operationConsulted.add(p.number);
                }
              }
            }
          } else if (call.name === "pdf_render") {
            const spec = String(args.pages ?? "1");
            const dpi = (args.dpi as number | undefined) ?? 150;
            const wanted = parsePageSpec(spec, document.pages.length).slice(
              0,
              RENDER_BATCH_CAP
            );
            opts.onActivity?.(`pdf_render: ${spec} @${dpi}dpi`);
            const pages = await opts.library.render(
              input.path,
              opts.access,
              wanted,
              { dpi },
              signal,
              hash
            );
            const processed: { page: number; image: ProcessImageResult }[] = [];
            for (const p of pages) {
              signal?.throwIfAborted();
              const resizeOptions =
                opts.runtime.model.inputLimits?.images?.resize;
              const image = await processImage(
                p.png,
                "image/png",
                resizeOptions ? { resizeOptions } : undefined
              );
              signal?.throwIfAborted();
              processed.push({ image, page: p.page });
            }
            if (pages.length) {
              operationImages.push(...processed);
              body = `Rendered ${pages.length} page(s) at ${dpi} DPI — processed images or explicit omission notes follow below. Read the images carefully (equations, diagrams, layout).`;
            } else {
              body = "ERROR: no pages rendered (spec matched nothing?)";
            }
          } else {
            throw new Error(`unknown tool "${call.name}"`);
          }
          // Do not send freshly forbidden/different evidence on the next model request.
          await ensure();
          toolResults.push(toolText(call.id, call.name, body));
          for (const { page, image } of operationImages) {
            if (image.ok) {
              operationRead.add(page);
              operationConsulted.add(page);
            }
          }
          renderedImages.push(...operationImages);
          for (const page of operationRead) {
            batchRead.add(page);
          }
          for (const page of operationConsulted) {
            batchConsulted.add(page);
          }
        } catch (error) {
          throwCancellation(error, signal);
          if (
            error instanceof SourceAccessError ||
            error instanceof PdfChangedError
          ) {
            throw error;
          }
          toolResults.push(
            toolText(call.id, call.name, `ERROR: ${errorText(error)}`)
          );
        }
      }
      messages = [...messages, ...toolResults];
      if (renderedImages.length) {
        const imageDocument = document;
        messages = [
          ...messages,
          {
            content: [
              {
                text: `The rendered page(s), in order (${renderedImages.map((p) => `p${p.page}`).join(", ")}):`,
                type: "text",
              },
              ...renderedImages.flatMap(({ page, image }) =>
                image.ok
                  ? [
                      {
                        text: [
                          pageName(page, labelFor(imageDocument, page)),
                          ...image.hints,
                        ].join("\n"),
                        type: "text" as const,
                      },
                      {
                        data: image.data,
                        mimeType: image.mimeType,
                        type: "image" as const,
                      },
                    ]
                  : [
                      {
                        text: `${pageName(page, labelFor(imageDocument, page))}: ${image.message}`,
                        type: "text" as const,
                      },
                    ]
              ),
            ],
            role: "user",
            timestamp: Date.now(),
          },
        ];
      }
      // No await between transcript append and bookkeeping: a fatal source check
      // in any later operation above discarded the entire pending batch.
      for (const page of batchRead) {
        read.add(page);
      }
      for (const page of batchConsulted) {
        consulted.add(page);
      }
    }
  } catch (error) {
    throwCancellation(error, signal);
    return result(`PDF failed: the reader crashed — ${errorText(error)}`);
  }
  // Never return a bounced ungrounded draft at the iteration ceiling.
  return result(
    `PDF failed: iteration limit (${MAX_ITERATIONS}) reached without a brief.`
  );
}

function infoText(document: PdfEvidence): string {
  const mean = Math.round(
    document.pages.reduce((sum, p) => sum + p.text_length, 0) /
      Math.max(document.pages.length, 1)
  );
  return [
    `File: ${document.path}`,
    `Pages: ${document.pages.length} (mean text length/page: ${mean})`,
    ...document.pages.map(
      (p) =>
        `p${p.number}${p.label === null ? "" : ` (printed label ${JSON.stringify(p.label)})`}: len=${p.text_length} img=${p.image_count} math=${p.math_density.toFixed(2)}`
    ),
  ].join("\n");
}
function outlineText(document: PdfEvidence, offset = 0, limit = 200): string {
  const selected = document.outline.slice(offset, offset + limit);
  const lines = [
    `Outline entries: ${document.outline.length}; offset: ${offset}`,
  ];
  let used = lines[0]!.length;
  let delivered = 0;
  for (const item of selected) {
    const line = JSON.stringify(
      item.title.length > 2000
        ? { ...item, title: item.title.slice(0, 2000), titleTruncated: true }
        : item
    );
    if (used + line.length + 1 > EXTRACT_CAP) {
      break;
    }
    lines.push(line);
    used += line.length + 1;
    delivered += 1;
  }
  const remaining = Math.max(0, document.outline.length - offset - delivered);
  if (remaining) {
    lines.push(
      `[Outline truncated: ${remaining} entries remain; call pdf_outline with offset ${offset + delivered} and limit (1–200) to continue.]`
    );
  }
  return lines.join("\n");
}
function extractText(
  document: PdfEvidence,
  spec: string
): { text: string; pages: number[] } {
  const selected = parsePageSpec(spec, document.pages.length);
  if (!selected.length) {
    return {
      pages: [],
      text: "No pages selected — page spec matched nothing.",
    };
  }
  let text = "";
  const pages: number[] = [];
  let total = 0;
  for (const n of selected) {
    const page = document.pages[n - 1]!;
    const header = `${total ? "\n" : ""}--- ${pageName(n, page.label)} ---\n`;
    const block = header + page.markdown;
    const available = Math.max(0, EXTRACT_CAP - text.length);
    text += block.slice(0, available);
    // Converter-produced code-unit provenance excludes generated heading/list/
    // escape prefixes, without stripping genuine source punctuation. A complete
    // first source code point must survive the copied output cap.
    const first =
      page.sourceStart === null
        ? undefined
        : page.markdown.codePointAt(page.sourceStart);
    if (
      page.sourceStart !== null &&
      first !== undefined &&
      available - header.length >= page.sourceStart + (first > 0xff_ff ? 2 : 1)
    ) {
      pages.push(n);
    }
    total += block.length;
  }
  if (total > EXTRACT_CAP) {
    text += `\n\n[Output truncated at ${EXTRACT_CAP} chars — narrow the page spec and extract in smaller batches.]`;
  }
  return { pages, text };
}
async function streamOnce(
  runtime: ModelRuntime,
  systemPrompt: string,
  messages: Message[],
  tools: Tool[],
  sessionId: string,
  signal?: AbortSignal,
  onUsage?: (usage: Usage) => void,
  beforeCall?: () => Promise<unknown>
): Promise<AssistantMessage> {
  signal?.throwIfAborted();
  // StreamFn permits Promise<AssistantMessageEventStream> (pi-agent-core 1.5.2 dist/types.d.ts:17).
  const message = await completeAssistant(
    runtime,
    normalizeContext({ messages, systemPrompt, tools }),
    {
      sessionId,
      ...(runtime.thinking === "off" ? {} : { reasoning: runtime.thinking }),
      ...(signal ? { signal } : {}),
    },
    {
      ...(beforeCall ? { beforeCall } : {}),
      onResponse: (response) => onUsage?.(response.usage),
    }
  );
  signal?.throwIfAborted();
  if (message.stopReason === "aborted") {
    throw new DOMException("aborted", "AbortError");
  }
  if (message.stopReason === "error") {
    throw new Error(providerErrorMessage(message));
  }
  return message;
}

/** LearnHarness jobs.ts:345-360 PDF-only delivery text, without a job marker/ID. */
export function pdfDeliveryText(
  result: Pick<PdfReaderResult, "path" | "brief">
): string {
  return PDF_FAILURE.test(result.brief)
    ? `${result.brief}\n\nContinue with what you can establish from the session and flag the gap to the learner.`
    : `PDF reading complete — the reader's brief on "${result.path}" follows, with page citations. Weave it into the lesson and cite pages when you use it:\n\n${result.brief}`;
}
