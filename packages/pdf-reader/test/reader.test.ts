import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import {
  createAssistantMessageEventStream,
  getCurrentSystemPrompt,
  getCurrentTools,
  type JsonObject,
  type Message,
  type SimpleStreamOptions,
} from "@earendil-works/pi-ai";
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux, type ModelRuntime } from "@learning-harness/models";
import { PdfSemanticSearch } from "@learning-harness/pdf-search";
import { memoryFolders, PdfLibrary } from "@learning-harness/sources";
import { pdfDeliveryText, runPdfReader } from "../src/index.ts";
import { BASE_INSTRUCTIONS, readerInstructions } from "../src/instructions.ts";
import { type TinyPage, tinyPdf } from "./helpers/tiny-pdf.ts";

const call = (name: string, args: JsonObject = {}) =>
  fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const finish = (quotes: unknown = [], text = "Synthetic answer (p. 1).") =>
  fauxAssistantMessage(
    text +
      "\n\n```pdf-quotes\n" +
      JSON.stringify(quotes) +
      "\n```\nPages consulted: 1"
  );

async function fixture(
  t: TestContext,
  pages: TinyPage[] = [1, 2, 3].map((n) => ({
    runs: [{ text: `Dose ${n} mg is not 5 mg.`, x: 72, y: 700 }],
  }))
) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const home = await mkdtemp(resolve(".scratch/tmp/reader-"));
  t.after(() => rm(home, { force: true, recursive: true }));
  const file = join(home, "source.pdf");
  await writeFile(file, tinyPdf(pages, pages.length >= 3));
  const protection = { home, protectedRoots: [join(home, "private")] };
  const folders = memoryFolders();
  await folders.write({ folders: [home] });
  const access = { folders, protection };
  const library = new PdfLibrary({
    protection,
    storeDirectory: join(home, "private", "text"),
  });
  const semantic = {
    search: async () => {
      throw new Error(
        "Embedding model download consent required; use exact search or extract."
      );
    },
  };
  return { access, file, home, library, semantic };
}

function runtime(steps: FauxResponseStep[], vision = false, promised = false) {
  const base = faux(steps).runtime;
  const requests: {
    messages: Message[];
    options: SimpleStreamOptions | undefined;
  }[] = [];
  const model = {
    ...base.model,
    input: vision
      ? (["text", "image"] as ("text" | "image")[])
      : (["text"] as ("text" | "image")[]),
  };
  const value: ModelRuntime = {
    model,
    stream: (m, ctx, opts) => {
      assert.equal(m, model);
      requests.push({ messages: structuredClone(ctx.messages), options: opts });
      const stream = base.stream(m, ctx, opts);
      return promised ? Promise.resolve(stream) : stream;
    },
    thinking: "high",
  };
  return { requests, value };
}

test("triage, outline, exact search, extract all: actual page metadata and checked quote; same Promise runtime", async (t) => {
  const f = await fixture(t);
  const r = runtime(
    [
      call("pdf_info"),
      call("pdf_outline"),
      call("pdf_search", { literal: true, query: "Dose 2" }),
      call("pdf_extract", { pages: "all" }),
      finish([{ page: 2, quote: "Dose 2 mg is not 5 mg." }]),
    ],
    false,
    true
  );
  const activity: string[] = [];
  let usage = 0;
  const result = await runPdfReader(
    { path: "~/source.pdf", question: "Dose?" },
    {
      ...f,
      onActivity: (l) => activity.push(l),
      onUsage: () => usage++,
      runtime: r.value,
    }
  );
  assert.equal(result.path, f.file);
  assert.deepEqual(result.pagesRead, [1, 2, 3]);
  assert.deepEqual(result.pagesConsulted, [1, 2, 3]);
  assert.deepEqual(result.pageReferences, [
    { label: "i", page: 1, read: true },
    { label: "ii", page: 2, read: true },
    { label: "1", page: 3, read: true },
  ]);
  assert.equal(result.quotes[0]?.status, "verified");
  assert.equal(result.quotes[0]?.label, "ii");
  assert.match(result.brief, /substring only/i);
  assert.ok(!result.brief.includes("pdf-quotes"));
  assert.equal(usage, 5);
  assert.equal(activity.length, 4);
  assert.ok(r.requests.every((x) => x.options?.reasoning === "high"));
  assert.equal(new Set(r.requests.map((x) => x.options?.sessionId)).size, 1);
  assert.ok(r.requests[0]?.options?.sessionId);
  assert.match(
    getCurrentSystemPrompt(r.requests[0]?.messages ?? []),
    /TRIAGE FIRST/
  );
  assert.match(JSON.stringify(r.requests.at(-1)?.messages), /printed label/);
  assert.match(pdfDeliveryText(result), /^PDF reading complete/);
  assert.ok(!JSON.stringify(result).includes('"messages"'));
});

test("upfront invalid sources make zero requests; original/home/tilde policy", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.home, "empty.pdf"), "");
  await writeFile(join(f.home, "garbage.pdf"), "garbage");
  for (const path of [
    join(f.home, "missing.pdf"),
    "empty.pdf",
    "garbage.pdf",
    join(f.home, "private", "secret.pdf"),
  ]) {
    const r = runtime([]);
    const result = await runPdfReader(
      { path, question: "q" },
      { ...f, runtime: r.value }
    );
    assert.match(result.brief, /^PDF failed:/);
    if (path === "empty.pdf" || path === "garbage.pdf") {
      assert.equal(result.path, join(f.home, path));
    }
    assert.equal(r.requests.length, 0);
  }
  for (const path of [f.file, "source.pdf", "~/source.pdf"]) {
    const r = runtime([call("pdf_extract", { pages: "1" }), finish()]);
    assert.equal(
      (await runPdfReader({ path, question: "q" }, { ...f, runtime: r.value }))
        .path,
      f.file
    );
  }
  await f.access.folders.write({ folders: [] });
  const r = runtime([]);
  assert.match(
    (
      await runPdfReader(
        { path: f.file, question: "q" },
        { ...f, runtime: r.value }
      )
    ).brief,
    /Access denied/
  );
  assert.equal(r.requests.length, 0);
});

test("metadata is not evidence; exactly one nudge then failure, never invention", async (t) => {
  const f = await fixture(t);
  const r = runtime([
    call("pdf_info"),
    call("pdf_outline"),
    finish([], "Invention"),
    finish([], "Invention again"),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value }
  );
  assert.match(result.brief, /^PDF failed:/);
  assert.ok(!result.brief.includes("Invention"));
  assert.deepEqual(result.pagesConsulted, []);
  assert.equal(r.requests.length, 4);
  assert.equal(
    r.requests
      .at(-1)
      ?.messages.filter(
        (m) =>
          m.role === "user" &&
          typeof m.content === "string" &&
          m.content.startsWith("You finished without")
      ).length,
    1
  );
});

test("exact search only consults visible first 40 hits, not all hits", async (t) => {
  const f = await fixture(
    t,
    Array.from({ length: 45 }, () => ({
      runs: [{ text: "needle", x: 72, y: 700 }],
    }))
  );
  const r = runtime([
    call("pdf_search", { context_lines: 0, query: "needle" }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value }
  );
  assert.deepEqual(result.pagesRead, []);
  assert.deepEqual(
    result.pagesConsulted,
    Array.from({ length: 40 }, (_, i) => i + 1)
  );
  assert.match(JSON.stringify(r.requests.at(-1)?.messages), /5 more hits/);
});

test("extract tracks valid pages with content delivered before 24000 cap; no arbitrary spec expansion", async (t) => {
  const f = await fixture(t, [
    {
      runs: Array.from({ length: 40 }, (_, i) => ({
        size: 1,
        text: "A".repeat(650),
        x: 10,
        y: 780 - i * 18,
      })),
    },
    {},
    { runs: [{ text: "late page", x: 72, y: 700 }] },
  ]);
  const r = runtime([
    call("pdf_extract", { pages: "0,1-9999999999999999999999999999999" }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value }
  );
  assert.deepEqual(result.pagesRead, [1]);
  assert.match(
    JSON.stringify(r.requests.at(-1)?.messages),
    /Output truncated at 24000 chars/
  );
});

test("text-only tool omitted and fabricated render refused at execution, then extract recovery", async (t) => {
  const f = await fixture(t);
  let renders = 0;
  const library = new Proxy(f.library, {
    get(target, key) {
      if (key === "render") {
        return () => {
          renders++;
          assert.fail("render unavailable");
        };
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const r = runtime([
    call("pdf_render", { pages: "1" }),
    call("pdf_extract", { pages: "1,99" }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, library, runtime: r.value }
  );
  assert.deepEqual(result.pagesRead, [1]);
  assert.equal(renders, 0);
  assert.ok(
    !getCurrentTools(r.requests[0]?.messages ?? []).some(
      (x) => x.name === "pdf_render"
    )
  );
  assert.match(
    getCurrentSystemPrompt(r.requests[0]?.messages ?? []),
    /rendering is unavailable/i
  );
  assert.match(
    JSON.stringify(r.requests.at(-1)?.messages),
    /ERROR:.*pdf_render.*unavailable/
  );
});

test("policy revocation and changed bytes after evidence fail without another request or quote verification", async (t) => {
  for (const change of ["policy", "bytes"]) {
    const f = await fixture(t);
    const r = runtime([
      call("pdf_extract", { pages: "1" }),
      async () => {
        if (change === "policy") {
          await f.access.folders.write({ folders: [] });
        } else {
          await writeFile(
            f.file,
            Buffer.concat([await readFile(f.file), Buffer.from("\n%change")])
          );
        }
        return finish([{ page: 1, quote: "Dose 1 mg" }]);
      },
    ]);
    const result = await runPdfReader(
      { path: f.file, question: "q" },
      { ...f, runtime: r.value }
    );
    assert.match(result.brief, /^PDF failed:/);
    assert.equal(result.quotes.length, 0);
    assert.equal(r.requests.length, 2);
  }
});

test("abort before first call and between iterations propagates even with non-error reason", async (t) => {
  const f = await fixture(t);
  for (const early of [true, false]) {
    const c = new AbortController();
    if (early) {
      c.abort("stop now");
    }
    const r = runtime([
      () => {
        c.abort("stop now");
        return call("pdf_extract", { pages: "1" });
      },
    ]);
    await assert.rejects(
      runPdfReader(
        { path: f.file, question: "q" },
        { ...f, abortSignal: c.signal, runtime: r.value }
      ),
      (e) => e === "stop now"
    );
    assert.equal(r.requests.length, early ? 0 : 1);
  }
});

test("vision render all caps at six, multiple calls preserve user-image order; real native synthetic PDF and model resize", async (t) => {
  const f = await fixture(
    t,
    Array.from({ length: 8 }, (_, i) => ({
      runs: [{ text: `Synthetic page ${i + 1}`, x: 72, y: 700 }],
    }))
  );
  const r = runtime(
    [
      fauxAssistantMessage(
        [
          fauxToolCall("pdf_render", { pages: "all" }),
          fauxToolCall("pdf_render", { dpi: 100, pages: "8,7" }),
        ],
        { stopReason: "toolUse" }
      ),
      finish(),
    ],
    true
  );
  const value = {
    ...r.value,
    model: {
      ...r.value.model,
      inputLimits: {
        images: { resize: { maxBytes: 4000, maxHeight: 80, maxWidth: 80 } },
      },
    },
  };
  // Keep runtime identity assertion while decorating only the resize-cap model object.
  const base = value.stream;
  value.stream = (_m, ctx, opts) => base(r.value.model, ctx, opts);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: value }
  );
  assert.deepEqual(result.pagesRead, [1, 2, 3, 4, 5, 6, 7, 8]);
  const messages = r.requests.at(-1)?.messages ?? [];
  const images = messages.flatMap((m) =>
    m.role === "user" && Array.isArray(m.content)
      ? m.content.filter((c) => c.type === "image")
      : []
  );
  assert.equal(images.length, 8);
  const imageMessage = messages.at(-1);
  assert.equal(imageMessage?.role, "user");
  assert.ok(messages.slice(-3, -1).every((m) => m.role === "toolResult"));
  if (imageMessage?.role === "user" && Array.isArray(imageMessage.content)) {
    assert.deepEqual(
      imageMessage.content
        .filter((c) => c.type === "text" && c.text.startsWith("Page"))
        .map((c) => (c.type === "text" ? c.text.split("\n")[0] : "")),
      [
        'Page 1 (printed label "i")',
        'Page 2 (printed label "ii")',
        ...Array.from(
          { length: 6 },
          (_, i) => `Page ${i + 3} (printed label "${i + 1}")`
        ),
      ]
    );
  }
  for (const image of images) {
    if (image.type === "image") {
      assert.ok(image.data.length < 4000);
      assert.ok(!JSON.stringify(result).includes(image.data));
      assert.ok(!pdfDeliveryText(result).includes(image.data));
    }
  }
});

test("omitted images are not reads; fabricated render schema bounds recover; image-only quotes never verify", async (t) => {
  const f = await fixture(t, [{ image: true }]);
  const r = runtime(
    [
      call("pdf_render", { dpi: 301, pages: "1" }),
      call("pdf_render", { pages: "all" }),
      call("pdf_extract", { pages: "99" }),
      finish(),
    ],
    true
  );
  const runtimeValue = {
    ...r.value,
    model: {
      ...r.value.model,
      inputLimits: { images: { resize: { maxBytes: 1 } } },
    },
    stream: (
      _m: unknown,
      ctx: Parameters<ModelRuntime["stream"]>[1],
      opts: Parameters<ModelRuntime["stream"]>[2]
    ) => r.value.stream(r.value.model, ctx, opts),
  };
  // After omissions the two finals get one nudge, then fail.
  const fallback = faux([finish()]).runtime;
  let count = 0;
  const { stream } = runtimeValue;
  runtimeValue.stream = (_m, ctx, opts) => {
    count++;
    return count <= 4
      ? stream(_m, ctx, opts)
      : fallback.stream(fallback.model, ctx, opts);
  };
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: runtimeValue }
  );
  assert.deepEqual(result.pagesRead, []);
  assert.deepEqual(result.pagesConsulted, []);
  assert.match(result.brief, /^PDF failed:/);
  assert.match(JSON.stringify(r.requests.at(-1)?.messages), /Image omitted/);
  const imageOnly = runtime(
    [
      call("pdf_render", { pages: "1" }),
      finish([{ page: 1, quote: "unseen text" }]),
    ],
    true
  );
  const visual = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: imageOnly.value }
  );
  assert.deepEqual(visual.pagesRead, [1]);
  assert.equal(visual.quotes[0]?.status, "unverified");
  assert.match(visual.brief, /UNVERIFIED.*No extracted text/);
});

test("real semantic service with fake embedding: weak notice retained, empty intervening pages not consulted, borrowed lifecycle", async (t) => {
  const f = await fixture(t, [
    { runs: [{ text: "First source words.", x: 72, y: 700 }] },
    {},
    { runs: [{ text: "Last source words.", x: 72, y: 700 }] },
  ]);
  let embeddingCalls = 0;
  let disposed = 0;
  const service = new PdfSemanticSearch({
    consent: async () => assert.fail("fake embedding must not acquire model"),
    embedding: {
      calculateInputLength: () => 10,
      dispose: async () => {
        disposed++;
      },
      embed: async (text) => {
        embeddingCalls++;
        return Array.from({ length: 768 }, (_, i) =>
          i === (text.startsWith("task:") ? 1 : 0) ? 1 : 0
        );
      },
    },
    fetcher: async () => assert.fail("no network"),
    modelDirectory: join(f.home, "private", "models"),
    protection: f.access.protection,
    storeDirectory: join(f.home, "private", "text"),
  });
  t.after(() => service.dispose());
  const r = runtime([
    call("pdf_search_meaning", { query: "query" }),
    finish([{ page: 3, quote: "Last source words." }]),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value, semantic: service }
  );
  assert.deepEqual(result.pagesConsulted, [1, 3]);
  assert.deepEqual(result.pagesRead, []);
  assert.equal(result.quotes[0]?.status, "verified");
  assert.equal(embeddingCalls, 2);
  assert.equal(disposed, 0);
  const messages = JSON.stringify(r.requests.at(-1)?.messages);
  assert.match(messages, /Weak match; this PDF may not cover the query\./);
  assert.match(messages, /PDF pages 1-3, score 0/);
  const toolResult = r.requests
    .at(-1)
    ?.messages.find(
      (m) => m.role === "toolResult" && m.toolName === "pdf_search_meaning"
    );
  const body =
    toolResult?.role === "toolResult"
      ? toolResult.content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("")
      : "";
  const labelsLine = body
    .split("\n")
    .find((line) => line.startsWith("Labels: "));
  assert.ok(labelsLine);
  assert.deepEqual(JSON.parse(labelsLine.slice("Labels: ".length)), [
    { label: "i", page: 1 },
    { label: "ii", page: 2 },
    { label: "1", page: 3 },
  ]);
});

test("semantic top_k defaults to 5 and enforces 1-10 without inference for invalid args", async (t) => {
  const f = await fixture(t);
  const top: number[] = [];
  const semantic = {
    search: async (
      path: string,
      access: typeof f.access,
      _query: string,
      k = 10,
      _signal?: AbortSignal,
      expectedHash?: string
    ) => {
      top.push(k);
      const snap = await f.library.snapshot(path, access);
      assert.equal(expectedHash, snap.contentHash);
      return {
        cacheHit: true,
        contentHash: snap.contentHash,
        hits: [
          {
            firstPage: 1,
            id: "fake",
            labels: [{ label: "i", page: 1 }],
            lastPage: 1,
            score: 1,
            text: "Dose 1 mg",
          },
        ],
        notice: null,
        passageCount: 1,
        status: "ok" as const,
        weakMatch: false,
      };
    },
  };
  const r = runtime([
    call("pdf_search_meaning", { query: "q", top_k: 0 }),
    call("pdf_search_meaning", { query: "q", top_k: 11 }),
    call("pdf_search_meaning", { query: "q" }),
    call("pdf_search_meaning", { query: "q", top_k: 10 }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value, semantic }
  );
  assert.deepEqual(top, [5, 10]);
  assert.deepEqual(result.pagesConsulted, [1]);
  assert.deepEqual(result.pagesRead, []);
});

test("source hash mismatch is caught before semantic consent/embed and before render source parsing", async (t) => {
  const f = await fixture(t);
  const snap = await f.library.snapshot(f.file, f.access);
  let consents = 0;
  const semantic = new PdfSemanticSearch({
    consent: async () => {
      consents++;
      return false;
    },
    fetcher: async () => assert.fail("network"),
    modelDirectory: join(f.home, "private", "models"),
    protection: f.access.protection,
    storeDirectory: join(f.home, "private", "text"),
  });
  t.after(() => semantic.dispose());
  await writeFile(
    f.file,
    Buffer.concat([await readFile(f.file), Buffer.from("\n%new bytes")])
  );
  await Promise.all(
    [
      f.library.evidence(f.file, f.access, undefined, snap.contentHash),
      f.library.render(f.file, f.access, [1], {}, undefined, snap.contentHash),
      f.library.search(f.file, f.access, "q", {}, undefined, snap.contentHash),
      semantic.search(f.file, f.access, "q", 5, undefined, snap.contentHash),
    ].map((promise) => assert.rejects(promise, /PDF content changed/))
  );
  assert.equal(consents, 0);
});

test("blank matching exact snippets do not establish evidence, but delivered nonblank surrounding context does", async (t) => {
  for (const image of [false, true]) {
    const f = await fixture(t, [{ image }]);
    const r = runtime([
      call("pdf_search", { context_lines: 0, query: "^$" }),
      finish(),
      finish(),
    ]);
    const result = await runPdfReader(
      { path: f.file, question: "q" },
      { ...f, runtime: r.value }
    );
    assert.deepEqual(result.pagesConsulted, []);
    assert.match(result.brief, /^PDF failed:/);
    assert.match(JSON.stringify(r.requests.at(-1)?.messages), />>> /);
  }
  const f = await fixture(t, [
    {
      runs: [
        { text: "Visible source line.", x: 72, y: 700 },
        { text: "Next visible line.", x: 72, y: 680 },
      ],
    },
  ]);
  const r = runtime([
    call("pdf_search", { context_lines: 1, query: "^$" }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value }
  );
  assert.deepEqual(result.pagesConsulted, [1]);
  assert.deepEqual(result.pagesRead, []);
});

test("stream termination without result is a failure; provider abort and tool-stage abort propagate", async (t) => {
  const f = await fixture(t);
  const base = runtime([]).value;
  const ended = createAssistantMessageEventStream();
  ended.end();
  assert.match(
    (
      await runPdfReader(
        { path: f.file, question: "q" },
        { ...f, runtime: { ...base, stream: () => ended } }
      )
    ).brief,
    /model stream ended without a result/
  );
  const aborted = createAssistantMessageEventStream();
  aborted.push({
    error: fauxAssistantMessage("", { stopReason: "aborted" }),
    reason: "aborted",
    type: "error",
  });
  await assert.rejects(
    runPdfReader(
      { path: f.file, question: "q" },
      { ...f, runtime: { ...base, stream: () => aborted } }
    ),
    { name: "AbortError" }
  );
  const c = new AbortController();
  const r = runtime([call("pdf_search_meaning", { query: "q" })]);
  await assert.rejects(
    runPdfReader(
      { path: f.file, question: "q" },
      {
        ...f,
        abortSignal: c.signal,
        runtime: r.value,
        semantic: {
          search: async () => {
            c.abort("tool stop");
            throw new Error("ordinary failure after cancellation");
          },
        },
      }
    ),
    (e) => e === "tool stop"
  );
  assert.equal(r.requests.length, 1);
});

test("copied base doctrine bytes, variant additions and original tool order don't drift", async (t) => {
  const expected = await readFile(
    new URL("./fixtures/base-instructions.txt", import.meta.url),
    "utf8"
  );
  assert.equal(BASE_INSTRUCTIONS, expected);
  assert.ok(readerInstructions(true).startsWith(expected));
  assert.ok(readerInstructions(false).startsWith(expected));
  assert.match(readerInstructions(true), /pdf_outline.*pdf_search_meaning/);
  const f = await fixture(t);
  const r = runtime([call("pdf_extract", { pages: "1" }), finish()], true);
  await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value }
  );
  assert.deepEqual(
    getCurrentTools(r.requests[0]?.messages ?? []).map((x) => x.name),
    [
      "pdf_info",
      "pdf_extract",
      "pdf_render",
      "pdf_search",
      "pdf_outline",
      "pdf_search_meaning",
    ]
  );
  assert.match(
    pdfDeliveryText({ brief: "PDF failed: x", path: "x" }),
    /Continue with what you can establish from the session and flag the gap to the learner\./
  );
});

test("outline pagination stays navigation only, bounded titles cannot stall continuation", async (t) => {
  const f = await fixture(t);
  const library = new Proxy(f.library, {
    get(target, key) {
      if (key === "evidence") {
        return async (...args: Parameters<PdfLibrary["evidence"]>) => {
          const doc = await target.evidence(...args);
          return {
            ...doc,
            outline: [
              { depth: 0, label: "i", page: 1, title: "X".repeat(25_000) },
              ...Array.from({ length: 204 }, (_, i) => ({
                depth: 0,
                label: "i",
                page: 1,
                title: `Entry ${i + 2}`,
              })),
            ],
          };
        };
      }
      const member = Reflect.get(target, key);
      return typeof member === "function" ? member.bind(target) : member;
    },
  });
  const r = runtime([
    call("pdf_outline"),
    call("pdf_outline", { limit: 5, offset: 200 }),
    call("pdf_extract", { pages: "1" }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, library, runtime: r.value }
  );
  assert.deepEqual(result.pagesConsulted, [1]);
  const output =
    r.requests
      .at(-1)
      ?.messages.filter(
        (m) => m.role === "toolResult" && m.toolName === "pdf_outline"
      )
      .flatMap((m) =>
        m.role === "toolResult"
          ? m.content.filter((c) => c.type === "text").map((c) => c.text)
          : []
      ) ?? [];
  assert.match(output[0] ?? "", /titleTruncated/);
  assert.match(output[0] ?? "", /offset 200/);
  assert.match(output[1] ?? "", /Entry 205/);
  assert.ok((output[0]?.length ?? 0) < 24_500);
});

test("single unread nudge can recover; isolated transcript and unique reader session IDs preserve wrapped stream options", async (t) => {
  const f = await fixture(t);
  const sessionIds: string[] = [];
  for (let i = 0; i < 2; i++) {
    const r = runtime([
      finish([], "unsupported draft"),
      call("pdf_extract", { pages: "1" }),
      finish(),
    ]);
    const { stream } = r.value;
    const wrapped: ModelRuntime = {
      ...r.value,
      stream: (m, context, options) => {
        assert.equal(options?.reasoning, undefined);
        sessionIds.push(options?.sessionId ?? "");
        // This represents the caller's authenticated transport/options wrapper; reader must call it.
        return stream(m, context, {
          ...options,
          cacheRetention: "short",
          maxTokens: 1234,
          transport: "sse",
        });
      },
      thinking: "off",
    };
    const result = await runPdfReader(
      { path: f.file, question: "only this question" },
      { ...f, runtime: wrapped }
    );
    assert.match(result.brief, /Synthetic answer/);
    const { requests } = r;
    assert.ok(
      requests.every(
        (x) =>
          x.options?.transport === "sse" &&
          x.options.cacheRetention === "short" &&
          x.options.maxTokens === 1234
      )
    );
    assert.equal(requests[0]?.messages.length, 2);
    assert.ok(
      !JSON.stringify(requests[0]?.messages).includes("Dose 2 mg"),
      "private snapshot is not injected wholesale"
    );
    assert.ok(!JSON.stringify(result).includes("unsupported draft"));
  }
  assert.notEqual(sessionIds[0], sessionIds[3]);
});

test("cancellation while consuming stream events stops tools and further calls", async (t) => {
  const f = await fixture(t);
  const c = new AbortController();
  const base = runtime([]).value;
  let calls = 0;
  const stream = createAssistantMessageEventStream();
  stream[Symbol.asyncIterator] = async function* () {
    yield { partial: fauxAssistantMessage(""), type: "start" as const };
    c.abort("mid-stream stop");
    yield {
      message: call("pdf_extract", { pages: "1" }),
      reason: "toolUse" as const,
      type: "done" as const,
    };
  };
  await assert.rejects(
    runPdfReader(
      { path: f.file, question: "q" },
      {
        ...f,
        abortSignal: c.signal,
        runtime: {
          ...base,
          stream: () => {
            calls++;
            return stream;
          },
        },
      }
    ),
    (e) => e === "mid-stream stop"
  );
  assert.equal(calls, 1);
});

test("invalid args and semantic consent failure recover using exact sources; iteration ceiling/model error", async (t) => {
  const f = await fixture(t);
  const r = runtime([
    call("pdf_search", { query: "[" }),
    call("pdf_search", { context_lines: 99, query: "x" }),
    call("pdf_search_meaning", { query: "q" }),
    call("pdf_extract", { pages: "1" }),
    finish(),
  ]);
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: r.value }
  );
  assert.deepEqual(result.pagesRead, [1]);
  assert.match(JSON.stringify(r.requests.at(-1)?.messages), /consent required/);
  const endless = runtime(Array.from({ length: 14 }, () => call("pdf_info")));
  const limit = await runPdfReader(
    { path: f.file, question: "q" },
    { ...f, runtime: endless.value }
  );
  assert.match(limit.brief, /PDF failed: iteration limit \(14\)/);
  assert.equal(endless.requests.length, 14);
  const error = runtime([
    fauxAssistantMessage("ignored", {
      errorMessage: "synthetic error",
      stopReason: "error",
    }),
  ]);
  assert.match(
    (
      await runPdfReader(
        { path: f.file, question: "q" },
        { ...f, runtime: error.value }
      )
    ).brief,
    /PDF failed: the reader crashed — synthetic error/
  );
});
