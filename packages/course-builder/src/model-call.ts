import type { Message, Tool } from "@earendil-works/pi-ai";
import { normalizeContext } from "@earendil-works/pi-ai";
import {
  completeAssistant,
  type ModelRuntime,
  providerErrorMessage,
} from "@learning-harness/models";
import type { Build, PricedModel } from "./schema.ts";

/** Raw provider usage is retained; listPrice null overrides CLI placeholder costs. */
export async function modelCall(input: {
  build: Build;
  runtime: ModelRuntime;
  priced: PricedModel;
  run: string;
  systemPrompt: string;
  messages: Message[];
  tools: Tool[];
  save: () => Promise<void>;
  signal?: AbortSignal;
}) {
  let accounting = Promise.resolve();
  const started = Date.now();
  try {
    const reply = await completeAssistant(
      input.runtime,
      normalizeContext({
        messages: input.messages,
        systemPrompt: input.systemPrompt,
        tools: input.tools,
      }),
      { ...(input.signal ? { signal: input.signal } : {}) },
      {
        onResponse: (response) => {
          input.build.calls.push({
            at: new Date().toISOString(),
            elapsedMs: Date.now() - started,
            listPrice:
              input.priced.priceAvailable === false
                ? null
                : response.usage.cost.total,
            model: {
              id: input.runtime.model.id,
              provider: input.runtime.model.provider,
              thinking: input.runtime.thinking,
            },
            run: input.run,
            usage: structuredClone(response.usage),
          });
          accounting = accounting.then(input.save);
          accounting.catch(() => undefined);
        },
      }
    );
    if (reply.stopReason === "error" || reply.stopReason === "aborted") {
      throw new Error(providerErrorMessage(reply));
    }
    return reply;
  } finally {
    await accounting;
  }
}
export const callPrice = (call: Build["calls"][number]): number | null =>
  call.listPrice === undefined ? call.usage.cost.total : call.listPrice;
export const NO_LIST_PRICE =
  "no list price; billed through your Claude Code plan";
