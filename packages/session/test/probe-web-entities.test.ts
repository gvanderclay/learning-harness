import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { RecordView } from "@learning-harness/record";
import { resolveEvidence } from "../src/probe-evidence.ts";

function resolve(markdown: string, quote: string | readonly string[]) {
  const view = {
    entries: [
      {
        id: "saved",
        kind: "tool",
        message: {
          details: {
            ok: true,
            source: {
              text: `Title\nhttps://example.com/\n\n${markdown}`,
              tool: "web_fetch",
            },
            web: {
              fetchedAt: "now",
              markdown,
              title: "Title",
              url: "https://example.com/",
            },
          },
          toolName: "web_fetch",
        },
      },
    ],
  } as unknown as RecordView;
  return resolveEvidence(
    view,
    (typeof quote === "string" ? [quote] : quote).map((value) => ({
      handle: "w1",
      quote: value,
    }))
  );
}
test("each page is decoded once per resolution pass, even with several references", (t) => {
  const markdown = "Intro. A&lt;B. C&amp;D. Tail.";
  let pageDecodes = 0;
  const original = String.prototype.matchAll;
  t.mock.method(
    String.prototype,
    "matchAll",
    function (this: string, expression: RegExp) {
      if (String(this) === markdown) {
        pageDecodes += 1;
      }
      return original.call(this, expression);
    }
  );
  const quotes = ["A<B", "C&D", "A&lt;B"];
  const first = resolve(markdown, quotes);
  assert.ok("evidence" in first);
  assert.equal(first.evidence.evidence.length, 3);
  assert.equal(pageDecodes, 1);
  const second = resolve(markdown, quotes);
  assert.ok("evidence" in second);
  assert.deepEqual(second, first);
  assert.equal(
    pageDecodes,
    2,
    "decoded pages are not retained across resolution passes"
  );
});

test("named and numeric entities match their characters and retain raw quotes, spans and full hashes", () => {
  for (const [raw, decoded] of [
    ["&lt;", "<"],
    ["&gt;", ">"],
    ["&amp;", "&"],
    ["&quot;", '"'],
    ["&apos;", "'"],
    ["&nbsp;", "\u00a0"],
    ["&#60;", "<"],
    ["&#x1F600;", "😀"],
    ["&#X3C;", "<"],
  ] as const) {
    const markdown = `Intro😀. A${raw}B. Tail.`;
    for (const quote of [`A${decoded}B`, `A${raw}B`]) {
      const r = resolve(markdown, quote);
      assert.ok("evidence" in r, JSON.stringify(r));
      const at = markdown.indexOf("A");
      const end = at + raw.length + 2;
      assert.deepEqual(
        r.evidence.evidence.map((e) => e.id),
        [
          `web:w1:${at}-${end}:${createHash("sha256").update(markdown).digest("hex")}`,
        ]
      );
      const [item] = r.evidence.evidence;
      assert.equal(item?.kind, "web");
      assert.ok(item && item.kind === "web");
      assert.equal(item.quote, `A${raw}B`);
    }
  }
});
test("decoding is one pass, leaves malformed/unknown entities literal, and preserves case/whitespace/punctuation", () => {
  for (const [page, quote] of [
    ["&amp;lt;", "<"],
    ["&unknown;", "?"],
    ["&#xD800;", "�"],
    ["&#x110000;", "�"],
    ["The &lt; target.", "the < target."],
    ["A&nbsp;B", "A B"],
    ["A\u00a0B", "&nbsp;"],
    ["A B", "&#32;"],
    ["A &lt; B.", "A < B!"],
  ] as const) {
    assert.ok("error" in resolve(page, quote));
  }
  assert.ok("evidence" in resolve("&amp;lt;", "&amp;lt;"));
  assert.ok("evidence" in resolve("&unknown;", "&unknown;"));
  assert.ok(
    "error" in resolve("&lt;".repeat(501), "<".repeat(501)),
    "the raw stored span still has the unchanged 2,000-character bound"
  );
});
test("run-2 capitalization errors stay refusals; entity-only variants resolve to the raw page", () => {
  const markdown =
    'It\'s important that non-functional requirements are put in the context of the system and, where possible, are quantified. For example, "the system should be low latency" is obvious and not very meaningful—nearly all systems should be low latency. "The system should have low latency search, &lt; 500ms," is much more useful as it identifies the part of the system that most needs to be low latency and provides a target.';
  const quote =
    '"the system should have low latency search, < 500ms," is much more useful as it identifies the part of the system that most needs to be low latency and provides a target.';
  const bad = resolve(markdown, quote);
  assert.ok("error" in bad);
  assert.ok(bad.error.includes("19 prefix characters match"));
  const full = resolve(markdown, `For example, ${quote}`);
  assert.ok("error" in full);
  assert.ok(full.error.includes("32 prefix characters match"));
  const corrected = resolve(markdown, quote.replace('"the', '"The'));
  assert.ok("evidence" in corrected);
  const [item] = corrected.evidence.evidence;
  assert.ok(item && item.kind === "web");
  assert.equal(item.quote, markdown.slice(markdown.indexOf('"The')));
});
