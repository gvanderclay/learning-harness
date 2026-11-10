// LearnHarness 713377f pdf-reader.ts:83-135 (AGPL-3.0); text-only and book additions below.
import type { Tool } from "@earendil-works/pi-ai";
import { Type } from "typebox";
export function createPdfTools(vision: boolean): Record<string, Tool> {
  const tools: Record<string, Tool> = {
    pdf_info: {
      name: "pdf_info",
      description:
        "Metadata + per-page triage signals for the PDF (page count, text length, image count, math density). ALWAYS call this first.",
      parameters: Type.Object({}),
    },
    pdf_extract: {
      name: "pdf_extract",
      description:
        "Extract text from pages (spec: 'all', '1-5', '1,3,7', '3'). Use pdf_info first; narrow the spec for big documents.",
      parameters: Type.Object({
        pages: Type.String({
          description: "Page spec, e.g. 'all', '1-5', '1,3,7'",
        }),
      }),
    },
    pdf_render: {
      name: "pdf_render",
      description:
        "Render pages to images and show them to you for visual reading (equations, diagrams, layout). DPI: 100 text, 150 default, 200 dense small print. Max 6 pages per call.",
      parameters: Type.Object({
        pages: Type.String({ description: "Page spec, e.g. '1-3' or '2,5,8'" }),
        dpi: Type.Optional(
          Type.Integer({
            minimum: 72,
            maximum: 300,
            description: "Render DPI (100 text / 150 default / 200 dense)",
          })
        ),
      }),
    },
    pdf_search: {
      name: "pdf_search",
      description:
        "Search the PDF's text by keyword or regex (case-insensitive); returns hits with context lines. Use for long documents before reading anything at length.",
      parameters: Type.Object({
        query: Type.String({ description: "Keyword or regex" }),
        context_lines: Type.Optional(
          Type.Integer({
            minimum: 0,
            maximum: 8,
            description: "Context lines around each hit (default 3)",
          })
        ),
        literal: Type.Optional(
          Type.Boolean({
            description:
              "true = treat the query literally (no regex; default false)",
          })
        ),
      }),
    },
  };
  tools.pdf_outline = {
    description:
      "Stored table of contents with depth, PDF page index and nullable printed label. Navigation only, not evidence. Use offset/limit to continue a truncated outline.",
    name: "pdf_outline",
    parameters: Type.Object({
      limit: Type.Optional(Type.Integer({ maximum: 200, minimum: 1 })),
      offset: Type.Optional(Type.Integer({ minimum: 0 })),
    }),
  };
  tools.pdf_search_meaning = {
    description:
      "Search this PDF by meaning, beside exact pdf_search (no fusion). Returns scores, page ranges and nullable printed labels; weak matches are retained. Requires local embeddings and caller-owned download consent; if unavailable use exact search/extract.",
    name: "pdf_search_meaning",
    parameters: Type.Object({
      query: Type.String({ maxLength: 16_384, minLength: 1 }),
      top_k: Type.Optional(
        Type.Integer({
          description: "Maximum semantic passages (default 5)",
          maximum: 10,
          minimum: 1,
        })
      ),
    }),
  };
  return Object.fromEntries(
    Object.entries(tools).filter(([name]) => vision || name !== "pdf_render")
  );
}
