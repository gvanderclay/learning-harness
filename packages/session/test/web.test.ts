import assert from "node:assert/strict";
import { watch } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { getCurrentTools } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { loadTeacherPrompt } from "@learning-harness/phases";
import { decodeFile } from "@learning-harness/record";
import { createWebClient } from "@learning-harness/web";
import { history } from "../src/history.ts";
import { WEB_PROMPT } from "../src/request.ts";
import { defaultWebClient, webTools } from "../src/web.ts";
import {
  askArgs,
  doneArgs,
  historical,
  id,
  labsDirectory,
  promptsDirectory,
  send,
  settled,
  start,
  startSessions,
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
    provenance?: unknown;
  };
  assert.equal(details.web.markdown.length, 1_100_010);
  assert.equal(details.web.title, "A page");
  assert.equal(details.web.url, "https://public.test/page");
  assert.ok(Number.isFinite(Date.parse(details.web.fetchedAt)));
  assert.ok(details.source.text.endsWith(details.web.markdown));
  assert.equal(
    details.provenance,
    undefined,
    "new web snapshots need no body offsets"
  );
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
  const sessions = await startSessions({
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
            const files = [
              "read",
              "ls",
              "find",
              "grep",
              "pdf",
              ...(armed ? ["web_search", "web_fetch"] : []),
            ];
            assert.deepEqual(
              names,
              policy === "historical"
                ? ["probe", "ask_user_question", ...files, "probe_done"]
                : [
                    "ask_user_question",
                    "probe_prepare",
                    "probe_source_gap",
                    ...files,
                  ]
            );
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
        let sessions = await startSessions({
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
        const path = join(
          labs,
          ".learning-harness",
          "sessions",
          `${sessionId}.json`
        );
        let legacyBytes: string | undefined;
        if (armed) {
          const file = decodeFile(JSON.parse(await readFile(path, "utf8")));
          const legacy = {
            ...file,
            entries: file.entries.map((entry) =>
              entry.kind === "tool" && entry.message.toolName === "web_fetch"
                ? {
                    ...entry,
                    message: {
                      ...entry.message,
                      details: {
                        ...(entry.message.details as object),
                        provenance: { body: { end: 1000, start: 999 } },
                      },
                    },
                  }
                : entry
            ),
          };
          assert.deepEqual(
            decodeFile(legacy),
            legacy,
            "legacy web body metadata still decodes verbatim"
          );
          legacyBytes = JSON.stringify(legacy);
          await writeFile(path, legacyBytes);
        }
        sessions = await startSessions({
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
        if (legacyBytes) {
          assert.equal(
            await readFile(path, "utf8"),
            legacyBytes,
            "reopen preserves legacy metadata bytes"
          );
        }
      }
    );
  }
}

test("the default session harness uses an explicit web stub, never the installed client", async (t) => {
  if (defaultWebClient) {
    t.mock.method(defaultWebClient, "search", () =>
      Promise.reject(new Error("ambient client invoked"))
    );
    t.mock.method(defaultWebClient, "fetch", () =>
      Promise.reject(new Error("ambient client invoked"))
    );
  }
  const { sessions, labs } = await start(t, [
    fauxAssistantMessage(
      fauxToolCall("web_search", { query: "must not leave this test" }),
      { stopReason: "toolUse" }
    ),
    fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
      stopReason: "toolUse",
    }),
  ]);
  const session = await historical(sessions, labs, "offline-default");
  await send(session, "goal", { kind: "message", text: "Find a source." });
  const result = session
    .view()
    .record.entries.find(
      (entry) =>
        entry.kind === "tool" && entry.message.toolName === "web_search"
    );
  assert.ok(result?.kind === "tool");
  assert.equal(result.message.isError, true);
  assert.ok(
    JSON.stringify(result.message).includes("explicit test web fixture")
  );
});

for (const name of ["web_search", "web_fetch", "read", "pdf"] as const) {
  test(`failed ${name} completes even when no visible source delivery exists`, async (t) => {
    const labs = await labsDirectory(t);
    const scripted = faux([
      fauxAssistantMessage(
        fauxToolCall(
          name,
          (
            {
              pdf: { path: "/missing.pdf", question: "Fixture?" },
              read: { path: "/missing.md" },
              web_fetch: { url: "https://public.test/" },
              web_search: { query: "fixture" },
            } as const
          )[name]
        ),
        { stopReason: "toolUse" }
      ),
      fauxAssistantMessage(fauxToolCall("ask_user_question", askArgs), {
        stopReason: "toolUse",
      }),
    ]);
    const sessions = await startSessions({
      labsDirectory: labs,
      models: scripted.runtime,
      promptsDirectory,
    });
    t.after(() => sessions.close());
    const session = await historical(sessions, labs, `failed-${name}`);
    await session.submit({
      action: { kind: "message", text: "Read supporting material." },
      id: id("goal"),
    });
    const events = await settled(session);
    const result = session
      .view()
      .record.entries.find(
        (entry) => entry.kind === "tool" && entry.message.toolName === name
      );
    assert.ok(result?.kind === "tool" && result.message.isError);
    assert.ok(
      events.some(
        (event) => event.type === "tool_call_start" && event.name === name
      )
    );
    const starts = events.filter(
      (event) => event.type === "tool_call_start" && event.name === name
    );
    assert.equal(starts.length, 1);
    const [started] = starts;
    assert.ok(started?.type === "tool_call_start");
    const ends = events.filter(
      (event) =>
        event.type === "tool_call_end" &&
        event.occurrence === started.occurrence
    );
    assert.equal(ends.length, 1);
    assert.ok(ends[0]?.type === "tool_call_end" && ends[0].failed);
    const deliveries = events.filter(
      (event) =>
        event.type === "message_end" && event.item.kind === "source-read"
    );
    assert.equal(
      deliveries.length,
      name === "pdf" ? 1 : 0,
      "Only failed PDF calls have a visible saved delivery; all calls still complete."
    );
  });
}

for (const armed of [false, true]) {
  test(`teacher registry and full prompt are deterministic with web armed: ${armed}`, async (t) => {
    const labs = await labsDirectory(t);
    const prompt = await loadTeacherPrompt(promptsDirectory);
    let observed = false;
    let deliveredPrompt: unknown;
    const client = armed
      ? {
          fetch: async (url: string) => ({
            markdown: "Fixture",
            title: "Fixture",
            url,
          }),
          search: async () => [],
        }
      : null;
    const scripted = faux([
      fauxAssistantMessage(fauxToolCall("probe_done", doneArgs), {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage("Ready to plan."),
      (context) => {
        observed = true;
        assert.deepEqual(
          getCurrentTools(context.messages).map((tool) => tool.name),
          [
            "quiz",
            "ask_user_question",
            "plan_init",
            "lab_list",
            "lab_read",
            "read",
            "ls",
            "find",
            "grep",
            "pdf",
            ...(armed ? ["web_search", "web_fetch"] : []),
            "visual",
          ]
        );
        deliveredPrompt = context.messages[0]?.content;
        assert.equal(
          deliveredPrompt,
          armed ? `${prompt}\n\n---\n\n${WEB_PROMPT}` : prompt
        );
        return fauxAssistantMessage(
          fauxToolCall("ask_user_question", askArgs),
          { stopReason: "toolUse" }
        );
      },
    ]);
    const sessions = await startSessions({
      labsDirectory: labs,
      models: scripted.runtime,
      promptsDirectory,
      web: client,
    });
    t.after(() => sessions.close());
    const session = await historical(sessions, labs, `web-teacher-${armed}`);
    await send(session, "goal", {
      kind: "message",
      text: "Learn shared work.",
    });
    assert.ok(observed);
    assert.ok(typeof deliveredPrompt === "string");
    for (const instruction of [
      "the plan is that track",
      "read its outline first (and the unit pages you need)",
      "make the plan's nodes its units in its order",
      "If you cannot fetch it, say so plainly before planning from your own knowledge",
    ]) {
      assert.ok(deliveredPrompt.includes(instruction), instruction);
    }
    assert.equal(scripted.remainingResponses(), 0);
  });
}
