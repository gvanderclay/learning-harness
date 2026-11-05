import { normalizeContext } from "@earendil-works/pi-ai";
import { chatgpt, type ModelRuntime } from "./index.ts";
import { loginErrorMessage } from "./login-error.ts";

const FAILURE = "Live request failed; error details are withheld.";

export async function checkLive(
  makeRuntime: () => Promise<ModelRuntime>,
  output: (message: string) => void,
  errorOutput: (message: string) => void
): Promise<boolean> {
  try {
    const runtime = await makeRuntime();
    const stream = await runtime.stream(
      runtime.model,
      normalizeContext({
        messages: [
          { content: "Reply with the word ok.", role: "user", timestamp: 0 },
        ],
      }),
      { maxRetries: 0 }
    );
    const result = await stream.result();
    if (result.stopReason === "error" || result.stopReason === "aborted") {
      throw new Error("Request failed");
    }
    const reply = result.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("")
      .slice(0, 200);
    const {
      input,
      output: outputTokens,
      cacheRead,
      cacheWrite,
      cacheWrite1h,
      reasoning,
      totalTokens,
    } = result.usage;
    output(`Provider: ${runtime.model.provider}
Model: ${runtime.model.id}
Stop reason: ${result.stopReason}
Reply: ${reply}
Token usage: ${JSON.stringify({ cacheRead, cacheWrite, cacheWrite1h, input, output: outputTokens, reasoning, totalTokens })}`);
    return true;
  } catch (error) {
    errorOutput(loginErrorMessage(error, FAILURE, false));
    return false;
  }
}

export function liveRuntime(): Promise<ModelRuntime> {
  const modelId = process.env.LH_MODEL;
  return chatgpt(modelId === undefined ? {} : { modelId });
}
