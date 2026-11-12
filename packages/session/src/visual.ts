import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Usage } from "@earendil-works/pi-ai";
import type { DebugCapture, ModelRuntime } from "@learning-harness/models";
import { runVisualMaker, sanitizeSvg } from "@learning-harness/visual-maker";
import { type TSchema, Type } from "typebox";
import { Value } from "typebox/value";

// LearnHarness a636647 jobs.ts:54–68/121–126/160–172; awaited static-only adaptation.
const parameters = Type.Object(
  {
    brief: Type.String({
      description:
        "Precise brief for ONE static figure: exactly what it must show — coordinates, labels, proportions, orientation. The maker sees NOTHING else of the lesson; a wrong or vague brief produces a wrong figure.",
      maxLength: 12_000,
      minLength: 1,
    }),
  },
  { additionalProperties: false }
);
const resultSchema = Type.Object({ notes: Type.String(), svg: Type.String() });
const detailsSchema = Type.Object({
  ok: Type.Boolean(),
  visual: Type.Object({ result: resultSchema }),
});
export function visualDeliveryText(result: {
  svg: string;
  notes: string;
}): string {
  return result.svg
    ? `Figure complete — rendered and inspected by the maker; shown in the lesson. Reference its elements by name. The maker's notes:\n\n${result.notes}`
    : `Figure failed: ${result.notes}\n\nExplain in prose or Mermaid and flag the gap; never claim a figure was shown.`;
}
export function visualTool(options: {
  readonly runtime: ModelRuntime;
  readonly capture?: DebugCapture;
  readonly turn: string;
}): AgentTool<TSchema> {
  return {
    description:
      "Have a sub-agent hand-author ONE precise SVG figure, render it, LOOK at the render, and iterate until correct. Use it for exact spatial pictures auto-layout diagrams can't do: coordinate geometry, number lines, vectors, function plots, physical layouts. For flows/relations/taxonomies write mermaid inline instead. The figure returns as this tool's awaited result and is shown in the lesson. A text-only model cannot inspect figures, so the tool reports failure without generating one. No image annotation.",
    execute: async (id, input: unknown, signal) => {
      signal?.throwIfAborted();
      if (!Value.Check(parameters, input)) {
        return {
          content: [
            {
              text: "Invalid visual arguments: provide one nonempty brief (at most 12000 characters).",
              type: "text",
            },
          ],
          details: { ok: false },
          isError: true,
        };
      }
      const capture = options.capture?.run({
        ctx: "visual-maker",
        toolCall: id,
        turn: options.turn,
      });
      const runtime = {
        ...options.runtime,
        stream:
          capture?.stream(options.runtime.stream) ?? options.runtime.stream,
      };
      const calls: Usage[] = [];
      capture?.note("maker start");
      const result = await runVisualMaker(input, {
        runtime,
        ...(signal ? { abortSignal: signal } : {}),
        onUsage: (usage) => calls.push(structuredClone(usage)),
      });
      signal?.throwIfAborted();
      const ok = result.svg.length > 0;
      const { model, thinking } = runtime;
      capture?.note(`maker end (${ok ? "complete" : "failed"})`);
      return {
        content: [{ text: visualDeliveryText(result), type: "text" }],
        details: {
          ok,
          visual: {
            calls,
            model: {
              api: model.api,
              id: model.id,
              provider: model.provider,
              thinking,
            },
            result,
          },
        },
        isError: !ok,
      };
    },
    executionMode: "sequential",
    label: "Figure maker",
    name: "visual",
    parameters,
  };
}

/** Never promote an interrupted, malformed, unsafe or mismatched saved result to a figure. */
export function savedVisual(message: {
  toolName: string;
  details?: unknown;
  isError: boolean;
  content: readonly { type: string; text?: string }[];
}) {
  if (
    message.toolName !== "visual" ||
    !Value.Check(detailsSchema, message.details)
  ) {
    return;
  }
  const {
    ok,
    visual: { result },
  } = message.details;
  if (
    ok === message.isError ||
    ok !== !!result.svg ||
    message.content.length !== 1 ||
    message.content[0]?.type !== "text" ||
    message.content[0].text !== visualDeliveryText(result)
  ) {
    return;
  }
  if (result.svg) {
    try {
      if (sanitizeSvg(result.svg) !== result.svg) {
        return;
      }
    } catch {
      return;
    }
  }
  return result;
}
