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
import { PhotonImage } from "@silvia-odwyer/photon-node";
import { pdfDeliveryText, runPdfReader } from "../src/index.ts";
import { readerInstructions } from "../src/instructions.ts";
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

test("extract cap never counts generated heading/list/escape prefixes, but retains actual source punctuation", async (t) => {
  const cases = [
    {
      name: "heading",
      prefix: 2,
      quote: "Unseen heading",
      runs: [
        { size: 20, text: "Unseen heading", x: 72, y: 720 },
        { text: "Unseen body", x: 72, y: 680 },
      ],
    },
    {
      name: "list",
      prefix: 2,
      quote: "Unseen item",
      runs: [{ text: "- Unseen item", x: 72, y: 700 }],
    },
    {
      name: "escaped list",
      prefix: 3,
      quote: "# Source item",
      runs: [{ text: "- # Source item", x: 72, y: 700 }],
    },
    {
      name: "escape",
      prefix: 1,
      quote: "# Literal source.",
      runs: [{ text: "# Literal source.", x: 72, y: 700 }],
    },
    {
      name: "genuine backslash",
      prefix: 0,
      quote: "\\# Literal source.",
      runs: [{ text: "\\# Literal source.", x: 72, y: 700 }],
    },
    {
      name: "genuine hyphen",
      prefix: 0,
      quote: "-",
      runs: [{ text: "-", x: 72, y: 700 }],
    },
    {
      name: "genuine heading punctuation",
      prefix: 2,
      quote: "# Source title",
      runs: [
        { size: 20, text: "# Source title", x: 72, y: 720 },
        { text: "Unseen body", x: 72, y: 680 },
      ],
    },
  ];
  for (const item of cases) {
    const f = await fixture(t, [
      { runs: [{ text: "Earlier source", x: 72, y: 700 }] },
      { runs: item.runs },
    ]);
    const doc = await f.library.evidence(f.file, f.access);
    for (const visible of [
      ...Array.from({ length: item.prefix }, (_, i) => i + 1),
      item.prefix + 1,
    ]) {
      const pad =
        24_000 -
        "--- Page 1 ---\n".length -
        "\n--- Page 2 ---\n".length -
        visible;
      const library = new Proxy(f.library, {
        get(target, key) {
          if (key === "evidence") {
            return async (...args: Parameters<PdfLibrary["evidence"]>) => {
              const current = await target.evidence(...args);
              return {
                ...current,
                pages: current.pages.map((p, i) =>
                  i === 0 ? { ...p, markdown: "A".repeat(pad) } : p
                ),
              };
            };
          }
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const r = runtime([
        call("pdf_extract", { pages: "all" }),
        finish([{ page: 2, quote: item.quote }]),
      ]);
      const result = await runPdfReader(
        { path: f.file, question: item.name },
        { ...f, library, runtime: r.value }
      );
      const sourceVisible = visible > item.prefix;
      assert.deepEqual(
        result.pagesRead,
        sourceVisible ? [1, 2] : [1],
        `${item.name}: ${visible} chars delivered`
      );
      assert.deepEqual(result.pagesConsulted, result.pagesRead);
      assert.deepEqual(
        result.pageReferences.map((p) => p.page),
        result.pagesRead
      );
      assert.equal(
        result.quotes[0]?.status,
        sourceVisible ? "verified" : "unverified"
      );
      if (!sourceVisible) {
        assert.match(result.quotes[0]?.reason ?? "", /not actually consulted/);
      }
      const toolResult = r.requests
        .at(-1)
        ?.messages.find((m) => m.role === "toolResult");
      const delivered =
        toolResult?.role === "toolResult" &&
        toolResult.content[0]?.type === "text"
          ? toolResult.content[0].text
          : "";
      const full = `--- Page 1 ---\n${"A".repeat(pad)}\n--- Page 2 ---\n${doc.pages[1]!.markdown}`;
      const expected =
        full.slice(0, 24_000) +
        (full.length > 24_000
          ? "\n\n[Output truncated at 24000 chars — narrow the page spec and extract in smaller batches.]"
          : "");
      assert.ok(
        delivered === expected,
        `${item.name}/${visible}: copied cap/text unchanged`
      );
    }
  }
});

test("extract sourceStart and cap use JS code units without counting a split source code point", async (t) => {
  const f = await fixture(t, [
    { runs: [{ text: "Earlier source", x: 72, y: 700 }] },
    { runs: [{ text: "Synthetic source", x: 72, y: 700 }] },
  ]);
  for (const visible of [1, 2]) {
    const pad =
      24_000 -
      "--- Page 1 ---\n".length -
      "\n--- Page 2 ---\n".length -
      visible;
    const library = new Proxy(f.library, {
      get(target, key) {
        if (key === "evidence") {
          return async (...args: Parameters<PdfLibrary["evidence"]>) => {
            const doc = await target.evidence(...args);
            return {
              ...doc,
              pages: doc.pages.map((page, index) =>
                index === 0
                  ? { ...page, markdown: "A".repeat(pad) }
                  : {
                      ...page,
                      markdown: "𝔸 source",
                      rawText: "𝔸 source",
                      sourceStart: 0,
                    }
              ),
            };
          };
        }
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const r = runtime([
      call("pdf_extract", { pages: "all" }),
      finish([{ page: 2, quote: "𝔸 source" }]),
    ]);
    const result = await runPdfReader(
      { path: f.file, question: "q" },
      { ...f, library, runtime: r.value }
    );
    assert.deepEqual(result.pagesRead, visible === 2 ? [1, 2] : [1]);
    assert.equal(
      result.quotes[0]?.status,
      visible === 2 ? "verified" : "unverified"
    );
  }
});

test("failed operation/batch evidence is discarded across extract/exact/semantic/render while prior transcript evidence remains", async (t) => {
  const image = new PhotonImage(new Uint8Array(4).fill(180), 1, 1);
  const png = Buffer.from(image.get_bytes());
  image.free();
  for (const kind of ["extract", "exact", "semantic", "render"] as const) {
    for (const point of ["post-tool", "later-tool"] as const) {
      for (const fault of ["revoked", "changed", "ordinary"] as const) {
        if (point === "later-tool" && fault === "ordinary") {
          continue;
        }
        const f = await fixture(t);
        let armed = false;
        let checks = 0;
        let triggered = false;
        const library = new Proxy(f.library, {
          get(target, key) {
            if (key === "render") {
              return async () => [{ page: 2, png }];
            }
            if (key === "evidence") {
              return async (...args: Parameters<PdfLibrary["evidence"]>) => {
                if (armed && !triggered) {
                  checks++;
                  if (checks === (point === "post-tool" ? 1 : 2)) {
                    triggered = true;
                    if (fault === "ordinary") {
                      throw new Error("synthetic post-tool check failed");
                    }
                    if (fault === "revoked") {
                      await f.access.folders.write({ folders: [] });
                    } else {
                      await writeFile(
                        f.file,
                        Buffer.concat([
                          await readFile(f.file),
                          Buffer.from("\n%revision"),
                        ])
                      );
                    }
                  }
                }
                return target.evidence(...args);
              };
            }
            const value = Reflect.get(target, key);
            return typeof value === "function" ? value.bind(target) : value;
          },
        });
        const semantic = {
          search: async () => {
            const doc = await f.library.snapshot(f.file, f.access);
            return {
              cacheHit: true,
              contentHash: doc.contentHash,
              hits: [
                {
                  firstPage: 2,
                  id: "fake",
                  labels: [{ label: "ii", page: 2 }],
                  lastPage: 2,
                  score: 1,
                  text: "Dose 2 mg is not 5 mg.",
                },
              ],
              notice: null,
              passageCount: 1,
              status: "ok" as const,
              weakMatch: false,
            };
          },
        };
        const targetCall = {
          exact: fauxToolCall("pdf_search", { literal: true, query: "Dose 2" }),
          extract: fauxToolCall("pdf_extract", { pages: "2" }),
          render: fauxToolCall("pdf_render", { pages: "2" }),
          semantic: fauxToolCall("pdf_search_meaning", { query: "q" }),
        }[kind];
        const r = runtime(
          [
            call("pdf_extract", { pages: "1" }),
            fauxAssistantMessage(
              [
                targetCall,
                ...(point === "later-tool"
                  ? [fauxToolCall("pdf_info", {})]
                  : []),
              ],
              { stopReason: "toolUse" }
            ),
            finish([{ page: 2, quote: "Dose 2 mg is not 5 mg." }]),
          ],
          kind === "render"
        );
        const result = await runPdfReader(
          { path: f.file, question: `${kind}/${point}/${fault}` },
          {
            ...f,
            library,
            onActivity: (line) => {
              if (
                line.startsWith(`${targetCall.name}:`) &&
                (kind !== "extract" || line === "pdf_extract: 2")
              ) {
                armed = true;
              }
            },
            runtime: r.value,
            semantic,
          }
        );
        assert.ok(triggered);
        assert.deepEqual(
          result.pagesRead,
          [1],
          `${kind}/${point}/${fault}: no undelivered read`
        );
        assert.deepEqual(
          result.pagesConsulted,
          [1],
          `${kind}/${point}/${fault}: no undelivered consultation`
        );
        assert.deepEqual(result.pageReferences, [
          { label: "i", page: 1, read: true },
        ]);
        if (fault === "ordinary") {
          assert.equal(r.requests.length, 3);
          assert.equal(result.quotes[0]?.status, "unverified");
          assert.match(
            JSON.stringify(r.requests.at(-1)?.messages),
            /ERROR: synthetic post-tool check failed/
          );
          assert.ok(
            !JSON.stringify(r.requests.at(-1)?.messages).includes(
              png.toString("base64")
            )
          );
        } else {
          assert.match(result.brief, /^PDF failed:/);
          assert.equal(r.requests.length, 2);
          assert.deepEqual(result.quotes, []);
        }
      }
    }
  }
});

test("recoverable failed operation discards its images/evidence but keeps successful operations in the same appended batch", async (t) => {
  const f = await fixture(
    t,
    [1, 2, 3, 4].map((n) => ({
      runs: [{ text: `Dose ${n} mg.`, x: 72, y: 700 }],
    }))
  );
  const image = new PhotonImage(new Uint8Array(4).fill(180), 1, 1);
  const png = Buffer.from(image.get_bytes());
  image.free();
  let armed = false;
  let failed = false;
  const library = new Proxy(f.library, {
    get(target, key) {
      if (key === "render") {
        return async () => [
          { page: 3, png },
          { page: 4, png: Buffer.from("not a png") },
        ];
      }
      if (key === "evidence") {
        return async (...args: Parameters<PdfLibrary["evidence"]>) => {
          if (armed && !failed) {
            failed = true;
            throw new Error("recoverable post-tool failure");
          }
          return target.evidence(...args);
        };
      }
      const value = Reflect.get(target, key);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const semantic = {
    search: async () => {
      const doc = await f.library.snapshot(f.file, f.access);
      return {
        cacheHit: true,
        contentHash: doc.contentHash,
        hits: [
          {
            firstPage: 2,
            id: "fake",
            labels: [{ label: "ii", page: 2 }],
            lastPage: 2,
            score: 1,
            text: "Dose 2 mg.",
          },
        ],
        notice: null,
        passageCount: 1,
        status: "ok" as const,
        weakMatch: false,
      };
    },
  };
  const r = runtime(
    [
      fauxAssistantMessage(
        [
          fauxToolCall("pdf_extract", { pages: "1" }),
          fauxToolCall("pdf_search_meaning", { query: "q" }),
          fauxToolCall("pdf_render", { pages: "3,4" }),
        ],
        { stopReason: "toolUse" }
      ),
      finish([{ page: 2, quote: "Dose 2 mg." }]),
    ],
    true
  );
  const result = await runPdfReader(
    { path: f.file, question: "q" },
    {
      ...f,
      library,
      onActivity: (line) => {
        if (line.startsWith("pdf_search_meaning:")) {
          armed = true;
        }
      },
      runtime: r.value,
      semantic,
    }
  );
  assert.ok(failed);
  assert.deepEqual(result.pagesRead, [1, 3]);
  assert.deepEqual(result.pagesConsulted, [1, 3]);
  assert.equal(result.quotes[0]?.status, "unverified");
  const messages = r.requests.at(-1)?.messages ?? [];
  assert.equal(messages.filter((m) => m.role === "toolResult").length, 3);
  const content = messages.flatMap((m) =>
    m.role === "user" && Array.isArray(m.content) ? m.content : []
  );
  assert.equal(content.filter((c) => c.type === "image").length, 1);
  assert.ok(
    content.some(
      (c) =>
        c.type === "text" &&
        c.text.includes("Page 4") &&
        c.text.includes("Image omitted")
    )
  );
  assert.match(
    JSON.stringify(messages),
    /ERROR: recoverable post-tool failure/
  );
});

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

test("E6: runtime reading advice matches the model's actual tools", async (t) => {
  for (const vision of [false, true]) {
    const f = await fixture(t);
    const r = runtime([call("pdf_extract", { pages: "1" }), finish()], vision);
    await runPdfReader(
      { path: f.file, question: "q" },
      { ...f, runtime: r.value }
    );
    const messages = r.requests[0]?.messages ?? [];
    const prompt = getCurrentSystemPrompt(messages);
    assert.equal(
      getCurrentTools(messages).some((tool) => tool.name === "pdf_render"),
      vision
    );
    if (vision) {
      assert.ok(prompt.includes("pdf_render"));
      assert.ok(prompt.includes("render every page that has meaningful"));
      assert.ok(prompt.includes("Render DPI guidance"));
    } else {
      assert.ok(!prompt.includes("pdf_render"));
      assert.ok(!prompt.includes("DPI"));
      assert.ok(!prompt.includes("render every"));
      assert.ok(!prompt.includes("extract and render"));
      assert.ok(!prompt.includes("extraction/rendering"));
      assert.ok(!prompt.includes("read it visually"));
      assert.ok(prompt.includes("rendering is unavailable"));
      assert.ok(prompt.includes("state any visual-evidence gap"));
    }
  }
});

test("copied base doctrine bytes, declared capability adaptations and original tool order don't drift", async (t) => {
  const expected = await readFile(
    new URL("./fixtures/base-instructions.txt", import.meta.url),
    "utf8"
  );
  // Only these capability edits may differ from the unchanged upstream fixture (spec §11).
  const visionRender = [
    "3. When the extracted text of a page looks math- or diagram-heavy, or garbled, call pdf_render for that",
    "   page and read it visually before drawing conclusions from it.",
  ].join("\n");
  const upstreamRender = [
    "3. When the extracted text of a page looks math- or diagram-heavy, or garbled, RENDER that",
    "   page and read it visually before drawing conclusions from it.",
  ].join("\n");
  const upstreamStrategy = expected.slice(
    expected.indexOf("2. Pick a strategy"),
    expected.indexOf("\n\nTool outputs")
  );
  const textStrategy = `2. Pick a strategy by document size:
   - SHORT (≤ 10 pages): extract the full text.
   - MEDIUM (11-40 pages): extract promising pages.
   - LONG (> 40 pages): pdf_search for the question's key terms first; extract only
     the pages that hit. Never read a long document front-to-back.
3. This model accepts text only: rendering is unavailable. Use text tools and state any visual-evidence gap.
   When extraction is garbled or depends on equations or diagrams not captured in text,
   limit the brief to reliable text and name what you could not verify.`;
  for (const vision of [true, false]) {
    const [base] = readerInstructions(vision).split(
      "\n\nBook evidence additions:"
    );
    assert.ok(base);
    const restored = vision
      ? base.replace(visionRender, upstreamRender)
      : base
          .replace(
            "Never read anything before this.",
            "Never read or render anything before this."
          )
          .replace(textStrategy, upstreamStrategy)
          .replace(
            "page spec, change the query.",
            "page spec, change the query, lower DPI."
          )
          .replace("extracted.", "extracted or rendered.");
    assert.equal(restored, expected);
  }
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
