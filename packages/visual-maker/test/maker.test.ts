import assert from "node:assert/strict";
import { test } from "node:test";
import { getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { renderSvg, runVisualMaker, sanitizeSvg } from "../src/index.ts";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><rect width="400" height="200" fill="white"/><text x="20" y="50" font-size="24">Origin</text></svg>';
const hasImage = /"type":"image"/u;
const finalSvg = /New|final SVG/u;
const textOnly = /text-only/u;
const unsupportedAttribute = /Unsupported SVG attribute/u;
const call = (name: string, args = {}) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
function runtime(steps: Parameters<typeof faux>[0], vision = true) {
  const scripted = faux(steps);
  return {
    ...scripted,
    runtime: {
      ...scripted.runtime,
      model: {
        ...scripted.runtime.model,
        input: vision
          ? (["text", "image"] as ("text" | "image")[])
          : (["text"] as ("text" | "image")[]),
      },
    },
  };
}
test("strict static SVG policy rejects active, external, encoded and malformed input", () => {
  assert.equal(sanitizeSvg(svg), svg);
  for (const bad of [
    svg.replace("</svg>", "<script>alert(1)</script></svg>"),
    svg.replace("<rect", '<rect onclick="x"'),
    svg.replace("</svg>", '<image href="https://example.org/x"/></svg>'),
    svg.replace('fill="white"', 'fill="url(https://example.org/x)"'),
    svg.replace('fill="white"', 'fill="url(&#35;x)"'),
    svg.replace("</svg>", "<foreignObject><div>hi</div></foreignObject></svg>"),
    svg.replace(
      "</svg>",
      '<style>@import "https://example.org";</style></svg>'
    ),
    svg.replace("</svg>", '<animate attributeName="href"/></svg>'),
    `<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>${svg}`,
    svg.replace("</svg>", "</g></svg>"),
    svg.replace('width="400"', 'width="999999999"'),
    svg.replace('height="200"', 'height="200" height="300"'),
  ]) {
    assert.throws(() => sanitizeSvg(bad), bad);
  }
});
test("E6: the figure background instruction names only sanitizer-accepted markup", async () => {
  let prompt = "";
  const f = runtime([
    (context) => {
      prompt = getCurrentSystemPrompt(context.messages);
      return call("write_svg", { svg });
    },
    call("render_svg"),
    fauxAssistantMessage("The origin is shown."),
  ]);
  const result = await runVisualMaker(
    { brief: "Show the origin." },
    { runtime: f.runtime }
  );
  assert.equal(result.svg, svg);
  assert.equal(prompt.split("White background").length - 1, 1);
  assert.ok(
    prompt.includes(
      'White background: a first <rect> covering the viewBox with fill="white"'
    )
  );
  assert.ok(!prompt.includes("<rect> or style"));
  assert.equal(sanitizeSvg(svg), svg);
  assert.throws(
    () => sanitizeSvg(svg.replace('fill="white"', 'style="fill:white"')),
    unsupportedAttribute
  );
});

test("real rasterizer produces bounded PNG from the safe source", async () => {
  const png = await renderSvg(svg);
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  assert.equal(png.readUInt32BE(16), 400);
  assert.equal(png.readUInt32BE(20), 200);
});
test("inspection raster includes marker arrowheads, not only the line shaft", async () => {
  const source =
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="0 0 100 80"><rect width="100" height="80" fill="white"/><defs><marker id="arrow" markerWidth="20" markerHeight="20" refX="20" refY="10" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L20,10 L0,20 Z" fill="black"/></marker></defs><line x1="10" y1="40" x2="90" y2="40" stroke="black" stroke-width="2" marker-end="url(#arrow)"/></svg>';
  const decoded = await loadImage(await renderSvg(source));
  const context = createCanvas(100, 80).getContext("2d");
  context.drawImage(decoded, 0, 0);
  const pixel = context.getImageData(74, 35, 1, 1).data;
  assert.ok(
    (pixel[0] ?? 255) < 64 && (pixel[3] ?? 0) > 0,
    "pixel inside arrowhead and away from shaft must be dark"
  );
});
test("finishing without render forces a look request, and post-render edits require another look", async () => {
  const edited = svg.replace("Origin", "Point");
  let looks = 0;
  const seen = (ctx: {
    messages: readonly { role: string; content: unknown }[];
  }) => {
    const user = ctx.messages.findLast((m) => m.role === "user");
    assert.match(JSON.stringify(user), hasImage);
    looks += 1;
    return looks === 1
      ? call("edit_svg", { new_text: "Point", old_text: "Origin" })
      : fauxAssistantMessage("The point is shown.");
  };
  const f = runtime([
    call("write_svg", { svg }),
    fauxAssistantMessage("Done."),
    seen,
    fauxAssistantMessage("Done."),
    seen,
  ]);
  const result = await runVisualMaker(
    { brief: "Show a point." },
    { runtime: f.runtime }
  );
  assert.equal(result.svg, edited);
  assert.equal(looks, 2);
  assert.equal(f.remainingResponses(), 0);
});
test("render then write in one batch cannot pass an old image as final verification", async () => {
  const f = runtime([
    call("write_svg", { svg }),
    fauxAssistantMessage(
      [
        fauxToolCall("render_svg", {}),
        fauxToolCall("write_svg", { svg: svg.replace("Origin", "New") }),
      ],
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage("Done."),
    (ctx) => {
      assert.match(JSON.stringify(ctx.messages.at(-1)), finalSvg);
      return fauxAssistantMessage("Checked.");
    },
  ]);
  const result = await runVisualMaker(
    { brief: "Show point" },
    { runtime: f.runtime }
  );
  assert.equal(result.svg, svg.replace("Origin", "New"));
});
test("text-only models make no requests and never deliver uninspected SVG", async () => {
  const f = runtime([], false);
  const result = await runVisualMaker(
    { brief: "Plot" },
    { runtime: f.runtime }
  );
  assert.equal(result.svg, "");
  assert.match(result.notes, textOnly);
});
test("iteration limit after rendering is not proof the model consumed the image", async () => {
  const f = runtime([call("write_svg", { svg }), call("render_svg", {})]);
  const result = await runVisualMaker(
    { brief: "Plot" },
    { maxIterations: 2, runtime: f.runtime }
  );
  assert.equal(result.svg, "");
});
test("length-stopped or failed final replies cannot deliver a figure", async () => {
  await Promise.all(
    (["length", "error", "aborted"] as const).map(async (stopReason) => {
      const f = runtime([
        call("write_svg", { svg }),
        call("render_svg", {}),
        fauxAssistantMessage("Done", { stopReason }),
      ]);
      if (stopReason === "aborted") {
        await assert.rejects(
          runVisualMaker({ brief: "Plot" }, { runtime: f.runtime }),
          { name: "AbortError" }
        );
      } else {
        assert.equal(
          (await runVisualMaker({ brief: "Plot" }, { runtime: f.runtime })).svg,
          ""
        );
      }
    })
  );
});
test("abort propagates rather than saving a failure figure", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    runVisualMaker(
      { brief: "Plot" },
      { abortSignal: controller.signal, runtime: runtime([]).runtime }
    ),
    { name: "AbortError" }
  );
});
