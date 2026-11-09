// Step 0 item 4: ONE live request to gpt-6-luna through ChatGPT sign-in, carrying one
// rendered page as an image in a user message, the way LearnHarness's reader does
// (713377f src/agent/subagents/pdf-reader.ts 335-355: a text label, then the image).
// Spends tokens. Run only with the owner's approval.
//
// usage: node live.mjs <page.png>
//
// Credentials come only from the app's own store through @learning-harness/models
// chatgpt(); this script never logs in. The page is the synthetic shapes page from
// make-test-pdf.mjs (3 red squares, 2 blue triangles), so no book content is sent.
import fs from "node:fs";
import { normalizeContext } from "@earendil-works/pi-ai";
import { chatgpt, loginErrorMessage } from "@learning-harness/models";

const [, , pngPath] = process.argv;
const png = fs.readFileSync(pngPath);
const EXPECTED = { blueTriangles: 2, redSquares: 3 };

let runtime;
try {
  runtime = await chatgpt({ modelId: "gpt-6-luna" });
} catch (error) {
  console.error(
    loginErrorMessage(error, "Could not open the app's ChatGPT credentials.")
  );
  process.exit(2);
}
if (!runtime.model.input.includes("image")) {
  console.error(`${runtime.model.id} does not accept image input`);
  process.exit(2);
}

const context = normalizeContext({
  messages: [
    {
      content: [
        {
          text: 'The rendered page(s), in order (p1). Count the shapes on the page. Reply with JSON only: {"redSquares": <number>, "blueTriangles": <number>}.',
          type: "text",
        },
        { text: "Page 1", type: "text" },
        {
          data: png.toString("base64"),
          mimeType: "image/png",
          type: "image",
        },
      ],
      role: "user",
      timestamp: Date.now(),
    },
  ],
});

const TRANSPORT =
  /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|network/i;
async function once() {
  const stream = await runtime.stream(runtime.model, context, {
    maxRetries: 0,
  });
  return stream.result();
}

let attempts = 0;
let result;
const t0 = performance.now();
for (;;) {
  attempts++;
  result = await once();
  const transportError =
    result.stopReason === "error" && TRANSPORT.test(result.errorMessage ?? "");
  // At most one retry, and only for a transport error (spec: no other retries).
  if (!transportError || attempts >= 2) break;
}
const seconds = (performance.now() - t0) / 1000;

const reply = result.content
  .filter((b) => b.type === "text")
  .map((b) => b.text)
  .join("")
  .trim();
let answer = null;
try {
  answer = JSON.parse(reply.replace(/^```(?:json)?\s*|\s*```$/g, ""));
} catch {
  /* reported as not parsed */
}
const correct =
  answer?.redSquares === EXPECTED.redSquares &&
  answer?.blueTriangles === EXPECTED.blueTriangles;
console.log(
  JSON.stringify(
    {
      attempts,
      correct,
      errorMessage:
        result.stopReason === "error" ? "withheld (see stopReason)" : undefined,
      expected: EXPECTED,
      imageBytes: png.length,
      model: runtime.model.id,
      provider: runtime.model.provider,
      reply: reply.slice(0, 300),
      seconds: Number(seconds.toFixed(1)),
      stopReason: result.stopReason,
      thinking: runtime.thinking,
      usage: result.usage,
    },
    null,
    1
  )
);
process.exitCode = correct ? 0 : 1;
