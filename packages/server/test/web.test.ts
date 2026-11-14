import assert from "node:assert/strict";
import { test } from "node:test";
import { getCurrentTools } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import { command, create, fixture, settled } from "./support.ts";

for (const armed of [false, true]) {
  test(`HTTP harness web availability is explicit and deterministic: ${armed}`, async (t) => {
    let names: string[] = [];
    let prompt = "";
    const web = armed
      ? {
          fetch: async (url: string) => ({
            markdown: "Fixture",
            title: "Fixture",
            url,
          }),
          search: async () => [],
        }
      : undefined;
    const f = await fixture(
      t,
      [
        (context) => {
          names = getCurrentTools(context.messages).map((tool) => tool.name);
          prompt = String(context.messages[0]?.content);
          return fauxAssistantMessage("Ready.");
        },
      ],
      {},
      undefined,
      undefined,
      web
    );
    const id = await create(f.app);
    await command(f.app, id, "goal", {
      kind: "message",
      text: "Learn shared work.",
    });
    await settled(f.sessions, id);
    assert.deepEqual(names, [
      "ask_user_question",
      "probe_prepare",
      "probe_source_gap",
      "read",
      "ls",
      "find",
      "grep",
      "pdf",
      ...(armed ? ["web_search", "web_fetch"] : []),
    ]);
    assert.equal(
      prompt.includes("Web search and page fetching are available"),
      armed
    );
  });
}
