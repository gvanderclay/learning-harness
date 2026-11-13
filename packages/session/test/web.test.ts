import assert from "node:assert/strict";
import { watch } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { getCurrentTools } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { createWebClient } from "@learning-harness/web";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import { WEB_PROMPT } from "../src/request.ts";
import { webTools } from "../src/web.ts";
import {
  askArgs,
  historical,
  id,
  labsDirectory,
  promptsDirectory,
  send,
} from "./support.ts";

const exitFailure = /fixture failure exit:4/u;
const localHost = /127\.0\.0\.1/u;

test("web tools await a stub executable, save complete snapshots and label data, and forward a public pre-check 403", async (t) => {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await mkdtemp(resolve(".scratch/tmp/web-tools-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const binary = join(root, "ketch");
  await copyFile(
    new URL("../../web/test/fixtures/ketch.fixture", import.meta.url),
    binary
  );
  await chmod(binary, 0o755);
  const client = createWebClient(binary, {
    request: async () => new Response(null, { status: 403 }),
    resolve: async () => ["8.8.8.8"],
  });
  assert.ok(client);
  const tools = webTools(client);
  const search = tools.find((tool) => tool.name === "web_search");
  const fetch = tools.find((tool) => tool.name === "web_fetch");
  assert.ok(search && fetch);
  const searched = await search.execute("s", { query: "hello interview" });
  assert.equal(searched.isError, false);
  assert.deepEqual(searched.details, {
    ok: true,
    source: {
      target: "hello interview",
      text:
        searched.content[0]?.type === "text" ? searched.content[0].text : "",
      tool: "web_search",
    },
    web: {
      query: "hello interview",
      results: [
        {
          description: "hello interview",
          title: "Result",
          url: "https://public.test/",
        },
      ],
    },
  });
  const fetched = await fetch.execute("f", { url: "https://public.test/page" });
  const details = fetched.details as {
    web: { url: string; title: string; markdown: string; fetchedAt: string };
    source: { title: string; text: string };
  };
  assert.equal(details.web.markdown.length, 1_100_010);
  assert.equal(details.web.title, "A page");
  assert.equal(details.web.url, "https://public.test/page");
  assert.ok(Number.isFinite(Date.parse(details.web.fetchedAt)));
  assert.ok(details.source.text.endsWith(details.web.markdown));
  const failed = await search.execute("bad", { query: "exit:4" });
  assert.equal(failed.isError, true);
  assert.match(JSON.stringify(failed), exitFailure);
  const denied = await fetch.execute("private", { url: "http://127.0.0.1/" });
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied), localHost);
});

test("session Abort reaches Ketch as SIGTERM and saves an aborted turn, not a successful source read", async (t) => {
  const labs = await labsDirectory(t);
  const binary = join(labs, "ketch");
  await copyFile(
    new URL("../../web/test/fixtures/ketch.fixture", import.meta.url),
    binary
  );
  await chmod(binary, 0o755);
  const client = createWebClient(binary);
  assert.ok(client);
  const ready = join(labs, "ready");
  const changed = new Promise<void>((done) => {
    const watcher = watch(labs, (_event, name) => {
      if (name === "ready") {
        watcher.close();
        done();
      }
    });
    t.after(() => watcher.close());
  });
  const scripted = faux([
    fauxAssistantMessage(
      fauxToolCall("web_search", { query: `wait:${ready}` }),
      { stopReason: "toolUse" }
    ),
  ]);
  const sessions = await Sessions.start({
    labsDirectory: labs,
    models: scripted.runtime,
    promptsDirectory,
    web: client,
  });
  t.after(() => sessions.close());
  const session = await historical(sessions, labs, "abort-ketch");
  await session.submit({
    action: { kind: "message", text: "Search." },
    id: id("goal"),
  });
  await changed;
  await session.abort();
  assert.equal(await readFile(`${ready}.terminated`, "utf8"), "SIGTERM");
  assert.equal(session.view().recovery.kind, "reply-aborted");
  assert.equal(
    history(session.view().record).filter((item) => item.kind === "source-read")
      .length,
    0
  );
  assert.equal(scripted.remainingResponses(), 0);
});

for (const policy of ["historical", "source-grounded"] as const) {
  for (const armed of [false, true]) {
    test(
      policy +
        " request arms web tools and paragraph exactly when available; saved search/fetch history survives reopen",
      async (t) => {
        const labs = await labsDirectory(t);
        const client = armed
          ? {
              fetch: async (url: string) => ({
                markdown: "Full delivered markdown\n".repeat(10_000),
                title: "",
                url,
              }),
              search: async (query: string) => [
                {
                  description: query,
                  title: "Lead",
                  url: "https://public.test/page",
                },
              ],
            }
          : null;
        const steps = armed
          ? ["web_search", "web_fetch", "ask_user_question"]
          : ["ask_user_question"];
        const scripted = faux(
          steps.map((name) => (context) => {
            const names = getCurrentTools(context.messages).map(
              (tool) => tool.name
            );
            const [first] = context.messages;
            const prompt =
              typeof first?.content === "string" ? first.content : "";
            assert.equal(names.includes("web_search"), armed);
            assert.equal(names.includes("web_fetch"), armed);
            assert.equal(prompt.includes(WEB_PROMPT), armed);
            assert.equal(prompt.split(WEB_PROMPT).length, armed ? 2 : 1);
            let args: Parameters<typeof fauxToolCall>[1] = askArgs;
            if (name === "web_search") {
              args = { query: "system design track" };
            }
            if (name === "web_fetch") {
              args = { url: "https://public.test/page" };
            }
            return fauxAssistantMessage(fauxToolCall(name, args), {
              stopReason: "toolUse",
            });
          })
        );
        let sessions = await Sessions.start({
          labsDirectory: labs,
          models: scripted.runtime,
          promptsDirectory,
          web: client,
        });
        t.after(() => sessions.close());
        const session =
          policy === "historical"
            ? await historical(sessions, labs, "web-history")
            : await sessions.createLearning({
                createId: "web-new",
                mechanics: "choice",
              });
        await send(session, "goal", { kind: "message", text: "Find a route." });
        assert.equal(scripted.remainingResponses(), 0);
        const items = history(session.view().record).filter(
          (item) => item.kind === "source-read"
        );
        assert.equal(items.length, armed ? 2 : 0);
        if (armed) {
          assert.equal(items[0]?.tool, "web_search");
          assert.equal(items[0]?.target, "system design track");
          assert.equal(items[1]?.tool, "web_fetch");
          assert.equal(
            items[1]?.title,
            "public.test",
            "untitled page falls back to host"
          );
          assert.ok(
            items[1]?.text.endsWith("Full delivered markdown\n".repeat(10_000))
          );
        }
        const sessionId = session.id;
        await sessions.close();
        sessions = await Sessions.start({
          labsDirectory: labs,
          models: scripted.runtime,
          promptsDirectory,
          web: client,
        });
        const reopened = await sessions.open(sessionId);
        assert.deepEqual(
          history(reopened.view().record).filter(
            (item) => item.kind === "source-read"
          ),
          items
        );
        assert.equal(scripted.remainingResponses(), 0, "open never fetches");
      }
    );
  }
}
