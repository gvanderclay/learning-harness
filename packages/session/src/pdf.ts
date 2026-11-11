import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import type { DebugCapture, ModelRuntime } from "@learning-harness/models";
import {
  type PdfReaderOptions,
  pdfDeliveryText,
  runPdfReader,
} from "@learning-harness/pdf-reader";
import { ModelConsentError } from "@learning-harness/pdf-search";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

// LearnHarness 713377f src/agent/tools/jobs.ts:70–77, exact descriptions.
const pdfInputSchema = Type.Object({
  path: Type.String({
    description:
      "Path to the learner's PDF (relative or absolute), exactly as they gave it.",
  }),
  question: Type.String({
    description:
      "What you need from the document — the specific content, explanation, or answer to extract and brief. The reader sees NOTHING else of the lesson.",
  }),
});
/** New-policy path declaration: a permitted discovered PDF is an honest input. */
const discoveredPdfInputSchema = Type.Object({
  path: Type.String({
    description:
      "Path to a permitted PDF (relative or absolute): the learner's own path or one you discovered inside the allowed folders.",
  }),
  question: Type.String({
    description:
      "What you need from the document — the specific content, explanation, or answer to extract and brief. The reader sees NOTHING else of the lesson.",
  }),
});
const nullable = Type.Union([Type.String(), Type.Null()]);
const usageSchema = Type.Object({
  cacheRead: Type.Number(),
  cacheWrite: Type.Number(),
  cacheWrite1h: Type.Optional(Type.Number()),
  cost: Type.Object({
    cacheRead: Type.Number(),
    cacheWrite: Type.Number(),
    input: Type.Number(),
    output: Type.Number(),
    total: Type.Number(),
  }),
  input: Type.Number(),
  output: Type.Number(),
  reasoning: Type.Optional(Type.Number()),
  totalTokens: Type.Number(),
});
export const pdfDetailsSchema = Type.Object({
  ok: Type.Boolean(),
  pdf: Type.Object({
    calls: Type.Array(usageSchema),
    model: Type.Object({
      api: Type.String(),
      id: Type.String(),
      provider: Type.String(),
      thinking: Type.String(),
    }),
    result: Type.Object({
      brief: Type.String(),
      contentHash: nullable,
      pageReferences: Type.Array(
        Type.Object({
          label: nullable,
          page: Type.Integer({ minimum: 1 }),
          read: Type.Boolean(),
        })
      ),
      pagesConsulted: Type.Array(Type.Integer({ minimum: 1 })),
      pagesRead: Type.Array(Type.Integer({ minimum: 1 })),
      path: Type.String(),
      question: Type.String(),
      quotes: Type.Array(
        Type.Object({
          label: nullable,
          page: Type.Union([Type.Integer(), Type.Null()]),
          quote: Type.String(),
          reason: Type.String(),
          status: Type.Union([
            Type.Literal("verified"),
            Type.Literal("unverified"),
          ]),
        })
      ),
    }),
  }),
  source: Type.Object({
    target: Type.String(),
    text: Type.String(),
    tool: Type.Literal("pdf"),
  }),
});
const failure = /^PDF failed:/iu;
/** Historical declaration: LearnHarness 713377f jobs.ts:70–77/127–132 intent, unchanged bytes. */
export const PDF_DESCRIPTION =
  "Read a learner-provided PDF on your behalf (triage, targeted extraction, visual page reading for equations and diagrams when the model supports images) and return a brief with page citations. Use it when the learner gives you a PDF path and you need its CONTENT for the lesson. The brief returns as this tool's awaited result. For quick looks at plain text files, use read instead. Only the learner's allowed folders are readable and protected-location denials apply; use ls to discover allowed folders.";
/** New-policy prober only (execution plan §4; behavior plan §6.2): a PDF the tutor
 * discovers inside the learner's allowed folders is an honest permitted input. Reader,
 * access and consent mechanics are unchanged; unstamped sessions keep the bytes above. */
export const DISCOVERED_PDF_DESCRIPTION =
  "Read a PDF from the learner's allowed folders on your behalf (triage, targeted extraction, visual page reading for equations and diagrams when the model supports images) and return a brief with page citations. Use it when the learner gives you a PDF path or you discover a relevant permitted PDF and you need its CONTENT for the lesson. The brief returns as this tool's awaited result. For quick looks at plain text files, use read instead. Only the learner's allowed folders are readable and protected-location denials apply; use ls to discover allowed folders.";
export function pdfTool(
  options: Omit<PdfReaderOptions, "runtime"> & {
    readonly runtime: ModelRuntime;
    readonly capture?: DebugCapture;
    readonly turn: string;
    /** Saved occurrence identity; provider call IDs can repeat across batches. */
    readonly callIdentity?: (rawId: string) => string;
    /** New-policy prober: permit a relevant permitted PDF found through discovery. */
    readonly discoveredPaths?: boolean;
  }
): AgentTool<TSchema> {
  const parameters =
    options.discoveredPaths === true
      ? discoveredPdfInputSchema
      : pdfInputSchema;
  return {
    // jobs.ts:127–132 intent; synchronous transport and always-restricted access.
    description:
      options.discoveredPaths === true
        ? DISCOVERED_PDF_DESCRIPTION
        : PDF_DESCRIPTION,
    execute: async (id, input: unknown, signal) => {
      signal?.throwIfAborted();
      if (!Value.Check(parameters, input)) {
        return {
          content: [
            {
              text: "Invalid pdf arguments: provide path and question strings.",
              type: "text",
            },
          ],
          details: { ok: false },
          isError: true,
        };
      }
      const capture = options.capture?.run({
        ctx: "pdf-reader",
        toolCall: options.callIdentity?.(id) ?? id,
        turn: options.turn,
      });
      const runtime = {
        ...options.runtime,
        stream:
          capture?.stream(options.runtime.stream) ?? options.runtime.stream,
      };
      const calls: Usage[] = [];
      capture?.note("reader start");
      const semantic: PdfReaderOptions["semantic"] = {
        search: async (...args) => {
          try {
            return await options.semantic.search(...args);
          } catch (error) {
            if (error instanceof ModelConsentError) {
              throw new Error(
                "Search by meaning is unavailable because the local model has not been downloaded or its cached weights are invalid. The learner can download it in Settings → PDF search by meaning. Continue this read using pdf_search, pdf_extract and, when available, pdf_render. Do not wait for a download or ask a lesson question to authorize it.",
                { cause: error }
              );
            }
            throw error;
          }
        },
      };
      const result = await runPdfReader(input, {
        access: options.access,
        library: options.library,
        runtime,
        semantic,
        ...(signal ? { abortSignal: signal } : {}),
        onActivity: (line) => capture?.note(line),
        onUsage: (usage) => calls.push(structuredClone(usage)),
      });
      const text = pdfDeliveryText(result);
      const ok = !failure.test(result.brief);
      const { model, thinking } = options.runtime;
      capture?.note(`reader end (${ok ? "complete" : "failed"})`);
      return {
        content: [{ text, type: "text" }],
        details: {
          ok,
          pdf: {
            calls,
            model: {
              api: model.api,
              id: model.id,
              provider: model.provider,
              thinking,
            },
            result,
          },
          source: { target: input.path, text, tool: "pdf" },
        },
        isError: !ok,
      };
    },
    executionMode: "sequential",
    label: "PDF reader",
    name: "pdf",
    parameters,
  };
}

/** Separate from generic source success validation: completed reader failures are inspectable,
 * but never successful reads. Saved delivery must match the adapter's deterministic envelope. */
export function savedPdf(message: {
  toolName: string;
  details?: unknown;
  isError: boolean;
  content: readonly { type: string; text?: string }[];
}) {
  const { details } = message;
  if (
    message.toolName !== "pdf" ||
    !Value.Check(pdfDetailsSchema, details) ||
    details.ok === message.isError ||
    details.ok === failure.test(details.pdf.result.brief) ||
    details.source.text !== pdfDeliveryText(details.pdf.result) ||
    message.content.length !== 1 ||
    message.content[0]?.type !== "text" ||
    message.content[0].text !== details.source.text
  ) {
    return;
  }
  return details.source;
}
