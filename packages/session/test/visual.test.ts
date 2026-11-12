import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { getCurrentSystemPrompt, getCurrentTools } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import { savedVisual, visualDeliveryText, visualTool } from "../src/visual.ts";
import {
  doneArgs,
  historical,
  labsDirectory,
  promptsDirectory,
  send,
} from "./support.ts";

const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200" viewBox="0 0 400 200"><rect width="400" height="200" fill="white"/><text x="20" y="50" font-size="24">Origin</text></svg>';
const call = (name: string, args = {}) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
const complete = /Figure complete/u;
const image = /"type":"image"/u;
const privateBytes = /data:image|image\/png|visual maker —/u;
test("teacher-only awaited maker saves exact checked figure and usage; reconnect/reopen is inert", async (t) => {
  const labs = await labsDirectory(t);
  const f = faux([
    (ctx) => {
      assert.equal(
        getCurrentTools(ctx.messages).some((tool) => tool.name === "visual"),
        false
      );
      return call("probe_done", doneArgs);
    },
    fauxAssistantMessage("Ready to plan."),
    (ctx) => {
      assert.ok(
        getCurrentTools(ctx.messages).some((tool) => tool.name === "visual")
      );
      assert.ok(
        getCurrentSystemPrompt(ctx.messages).includes("precise static figures")
      );
      return call("visual", { brief: "Show an origin." });
    },
    (ctx) => {
      assert.ok(
        getCurrentSystemPrompt(ctx.messages).includes("verify by looking")
      );
      assert.equal(
        JSON.stringify(ctx.messages).includes(doneArgs.assessment.summary),
        false,
        "maker only sees brief"
      );
      return call("write_svg", { svg });
    },
    call("render_svg"),
    (ctx) => {
      assert.match(JSON.stringify(ctx.messages.at(-1)), image);
      return fauxAssistantMessage("The origin is labelled.");
    },
    (ctx) => {
      assert.match(JSON.stringify(ctx.messages.at(-1)), complete);
      return fauxAssistantMessage("Notice the origin at the left.");
    },
  ]);
  const runtime = {
    ...f.runtime,
    model: {
      ...f.runtime.model,
      input: ["text", "image"] as ("text" | "image")[],
    },
  };
  let manager = await Sessions.start({
    labsDirectory: labs,
    models: runtime,
    promptsDirectory,
  });
  t.after(() => manager.close());
  const session = await historical(manager, labs, "visual");
  await send(session, "goal", { kind: "message", text: "Plot an origin." });
  assert.equal(f.remainingResponses(), 0);
  const view = session.view().record;
  const delivered = history(view).filter((item) => item.kind === "figure");
  assert.deepEqual(
    delivered.map((figure) => ({ notes: figure.notes, svg: figure.svg })),
    [{ notes: "The origin is labelled.", svg }]
  );
  const entry = view.entries.find(
    (e) => e.kind === "tool" && e.message.toolName === "visual"
  );
  assert.ok(entry?.kind === "tool");
  const details = entry.message.details as {
    visual: {
      calls: unknown[];
      model: { id: string };
      result: { svg: string };
    };
  };
  assert.equal(details.visual.calls.length, 3);
  assert.equal(details.visual.model.id, runtime.model.id);
  assert.equal(details.visual.result.svg, svg);
  const saved = await readFile(
    join(labs, ".learning-harness/sessions", `${session.id}.json`),
    "utf8"
  );
  assert.doesNotMatch(saved, privateBytes);
  const feed = await session.watch();
  const first = await feed.events[Symbol.asyncIterator]().next();
  assert.ok(!first.done, "Reconnect must yield a snapshot before closing");
  assert.equal(first.value.type, "snapshot");
  if (first.value?.type === "snapshot") {
    assert.deepEqual(
      first.value.snapshot.history.filter((i) => i.kind === "figure"),
      delivered
    );
  }
  feed.close();
  await manager.close();
  const unopened = faux([]);
  manager = await Sessions.start({
    labsDirectory: labs,
    models: unopened.runtime,
    promptsDirectory,
  });
  const reopened = await manager.open(session.id);
  assert.deepEqual(
    history(reopened.view().record).filter((i) => i.kind === "figure"),
    delivered
  );
  assert.equal(unopened.remainingResponses(), 0);
});
test("text-only failure is saved visibly, unsafe/incomplete or forged results never promote to figure", async () => {
  const f = faux([]);
  const tool = visualTool({
    runtime: { ...f.runtime, model: { ...f.runtime.model, input: ["text"] } },
    turn: "test",
  });
  const result = await tool.execute("visual", { brief: "Plot origin" });
  assert.equal(result.isError, true);
  const message = {
    ...result,
    isError: result.isError === true,
    toolName: "visual",
  };
  const saved = savedVisual(message);
  assert.equal(saved?.svg, "");
  assert.ok(saved?.notes.includes("text-only"));
  const unsafe = {
    notes: "Done",
    svg: svg.replace("</svg>", "<script>bad()</script></svg>"),
  };
  assert.equal(
    savedVisual({
      content: [{ text: visualDeliveryText(unsafe), type: "text" }],
      details: { ok: true, visual: { result: unsafe } },
      isError: false,
      toolName: "visual",
    }),
    undefined
  );
  assert.equal(
    savedVisual({ ...message, content: [{ text: "Forged", type: "text" }] }),
    undefined
  );
  assert.equal(
    savedVisual({ ...message, details: { kind: "interrupted" } }),
    undefined
  );
  const invalid = await tool.execute("invalid", {
    brief: "",
    image: "/some/file",
  });
  assert.equal(invalid.isError, true);
});
