// LearnHarness a636647 visual-maker.ts:121–394, adapted (AGPL-3.0); spec §11.
import { randomUUID } from "node:crypto";
import {
  type AssistantMessage,
  type Message,
  normalizeContext,
  type ToolResultMessage,
  type Usage,
} from "@earendil-works/pi-ai";
import {
  completeAssistant,
  type ModelRuntime,
  providerErrorMessage,
} from "@learning-harness/models";
import { processImage } from "@learning-harness/pdf-reader";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { visualInstructions } from "./instructions.ts";
import { renderSvg, sanitizeSvg } from "./svg.ts";

// biome-ignore lint/performance/noBarrelFile: root-only public package boundary.
export { renderSvg, sanitizeSvg } from "./svg.ts";

export interface VisualResult {
  readonly notes: string;
  readonly svg: string;
}
export interface VisualMakerOptions {
  readonly abortSignal?: AbortSignal;
  readonly maxIterations?: number;
  readonly onUsage?: (usage: Usage) => void;
  readonly runtime: ModelRuntime;
}
const tools = [
  {
    description:
      "Write the complete SVG source for the figure (overwrites any previous version).",
    name: "write_svg",
    parameters: Type.Object({
      svg: Type.String({
        description: 'Complete <svg xmlns="…">…</svg> markup.',
      }),
    }),
  },
  {
    description:
      "Replace one exact spot in the current SVG: old_text must appear EXACTLY ONCE and is replaced by new_text. Call write_svg first. For larger changes, write_svg the whole document.",
    name: "edit_svg",
    parameters: Type.Object({
      new_text: Type.String(),
      old_text: Type.String(),
    }),
  },
  {
    description:
      "Render the current SVG to a PNG and show it to you for inspection. No arguments.",
    name: "render_svg",
    parameters: Type.Object({}),
  },
];
const toolText = (
  id: string,
  name: string,
  text: string
): ToolResultMessage => ({
  content: [{ text, type: "text" }],
  isError: text.startsWith("ERROR:"),
  role: "toolResult",
  timestamp: Date.now(),
  toolCallId: id,
  toolName: name,
});
const failedNotes = /^FAILED:\\s*/iu;
const failure = (reason: string): VisualResult => ({
  notes: `FAILED: ${reason}`,
  svg: "",
});

export async function runVisualMaker(
  input: { readonly brief: string },
  opts: VisualMakerOptions
): Promise<VisualResult> {
  const signal = opts.abortSignal;
  signal?.throwIfAborted();
  if (!opts.runtime.model.input.includes("image")) {
    return failure(
      "the configured text-only model cannot inspect rendered figures. Use Mermaid inline or explain in prose."
    );
  }
  const sessionId = randomUUID();
  const messages: Message[] = [
    {
      content: [
        "Brief for ONE precise figure (from the teacher, verbatim — it is everything you know):",
        input.brief.trim() || "(no brief)",
        "",
        "Author the SVG, render it, look at it, iterate until correct, then finish with your notes.",
      ].join("\n"),
      role: "user",
      timestamp: Date.now(),
    },
  ];
  let current: string | null = null;
  let shown: string | null = null;
  let inspected: string | null = null;
  const show = async (svg: string, final: boolean) => {
    const png = await renderSvg(svg);
    signal?.throwIfAborted();
    const resizeOptions = opts.runtime.model.inputLimits?.images?.resize;
    const image = await processImage(
      png,
      "image/png",
      resizeOptions ? { resizeOptions } : undefined
    );
    signal?.throwIfAborted();
    if (!image.ok) {
      throw new Error(image.message);
    }
    shown = svg;
    return {
      content: [
        {
          text: [
            final
              ? "You finished without looking at a render of your final SVG. Above is its render. If it is correct and clean, reply with just your notes; otherwise call write_svg with fixes and render again."
              : "Here is the current render of your SVG — inspect it critically (geometry, labels, clipping, readability):",
            ...image.hints,
          ].join("\n"),
          type: "text" as const,
        },
        { data: image.data, mimeType: image.mimeType, type: "image" as const },
      ],
      role: "user" as const,
      timestamp: Date.now(),
    };
  };
  try {
    for (
      let iteration = 0;
      iteration < (opts.maxIterations ?? 8);
      iteration += 1
    ) {
      signal?.throwIfAborted();
      const reply = await streamOnce(
        opts.runtime,
        messages,
        sessionId,
        signal,
        opts.onUsage
      );
      signal?.throwIfAborted();
      // Merely appending an image is not a look: a completed next model request must consume it.
      if (reply.stopReason !== "stop" && reply.stopReason !== "toolUse") {
        return failure("the maker did not complete its response.");
      }
      inspected = shown;
      messages.push(reply);
      const calls = reply.content.filter((c) => c.type === "toolCall");
      if (!calls.length) {
        if (!current) {
          return failure("the maker never wrote an SVG.");
        }
        if (inspected !== current) {
          messages.push(await show(current, true));
          continue;
        }
        const notes = reply.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("")
          .trim();
        if (failedNotes.test(notes)) {
          return failure(notes.replace(failedNotes, ""));
        }
        return { notes: notes || "Figure inspected.", svg: current };
      }
      const results: ToolResultMessage[] = [];
      let renderMessage: Awaited<ReturnType<typeof show>> | undefined;
      for (const call of calls) {
        try {
          const tool = tools.find((t) => t.name === call.name);
          if (
            !tool ||
            call.argumentsError ||
            !Value.Check(tool.parameters, call.arguments)
          ) {
            throw new Error("Invalid tool or arguments.");
          }
          if (call.name === "write_svg") {
            current = sanitizeSvg(String(call.arguments.svg));
            results.push(
              toolText(
                call.id,
                call.name,
                "Saved. Call render_svg to look at it."
              )
            );
          } else if (call.name === "edit_svg") {
            if (!current) {
              throw new Error("Nothing to edit — call write_svg first.");
            }
            const old = String(call.arguments.old_text),
              replacement = String(call.arguments.new_text);
            if (!old || current.split(old).length !== 2) {
              throw new Error("old_text must appear EXACTLY ONCE.");
            }
            current = sanitizeSvg(current.replace(old, () => replacement));
            results.push(
              toolText(
                call.id,
                call.name,
                "OK — replaced 1 occurrence. Call render_svg to look at the edited SVG."
              )
            );
          } else {
            if (!current) {
              throw new Error("Nothing to render — call write_svg first.");
            }
            renderMessage = await show(current, false);
            results.push(
              toolText(
                call.id,
                call.name,
                "Rendered — the PNG follows in the next message. Look at it."
              )
            );
          }
        } catch (error) {
          signal?.throwIfAborted();
          results.push(
            toolText(
              call.id,
              call.name,
              `ERROR: ${error instanceof Error ? error.message : String(error)} Fix it and render again.`
            )
          );
        }
      }
      messages.push(...results);
      if (renderMessage) {
        messages.push(renderMessage);
      }
    }
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === "AbortError") {
      throw error;
    }
    return failure(
      `the maker crashed — ${error instanceof Error ? error.message : String(error)}`
    );
  }
  // Unlike upstream, the ceiling never claims an appended-but-unconsumed PNG was inspected.
  return failure(
    "iteration limit reached without a completed final inspection."
  );
}
async function streamOnce(
  runtime: ModelRuntime,
  messages: Message[],
  sessionId: string,
  signal?: AbortSignal,
  onUsage?: (usage: Usage) => void
): Promise<AssistantMessage> {
  const message = await completeAssistant(
    runtime,
    normalizeContext({ messages, systemPrompt: visualInstructions, tools }),
    {
      sessionId,
      ...(runtime.thinking === "off" ? {} : { reasoning: runtime.thinking }),
      ...(signal ? { signal } : {}),
    },
    {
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
