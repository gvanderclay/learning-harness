import type { StreamFn, ThinkingLevel } from "@earendil-works/pi-agent-core";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";

export interface ModelRuntime {
  readonly model: Model<Api>;
  readonly stream: StreamFn;
  readonly thinking: ThinkingLevel;
}
/** Minimum real path: OpenCode Go API key, never ambient OpenAI or Pi auth files. */
export async function opencodeGo(input: {
  readonly modelId: string;
  readonly apiKey: string;
}): Promise<ModelRuntime> {
  throw new Error("not implemented");
}
export interface FauxRuntime {
  remainingResponses(): number;
  readonly runtime: ModelRuntime;
}
export function faux(responses: readonly FauxResponseStep[]): FauxRuntime {
  throw new Error("not implemented");
}
export function defaultThinking(model: Model<Api>): ThinkingLevel {
  throw new Error("not implemented");
}
export function allowedEnvironment(
  input: Readonly<Record<string, string | undefined>>
): Readonly<Record<string, string>> {
  throw new Error("not implemented");
}
