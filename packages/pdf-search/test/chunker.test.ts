import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkPages } from "../src/chunker.ts";

// Faithful pure reference of research scripts/extract.mjs: no product helper calls.
function reference(pages: readonly { number: number; rawText: string }[]) {
  const out: { text: string; firstPage: number; lastPage: number }[] = [];
  let words: string[] = [],
    first = 0,
    last = 0;
  const flush = () => {
    if (words.length) {
      out.push({ firstPage: first, lastPage: last, text: words.join(" ") });
    }
    words = [];
    first = 0;
  };
  for (const page of pages) {
    const ws = page.rawText.split(" ").filter(Boolean);
    let k = 0;
    while (k < ws.length) {
      if (!first) {
        first = page.number;
      }
      last = page.number;
      const take = Math.min(250 - words.length, ws.length - k);
      words.push(...ws.slice(k, k + take));
      k += take;
      if (words.length >= 250) {
        flush();
      }
    }
    if (words.length >= 120) {
      flush();
    }
  }
  flush();
  return out;
}
for (const counts of [
  [119],
  [120],
  [249],
  [250],
  [251],
  [119, 0, 1],
  [1, 119, 0, 251, 2],
  [0, 0],
  [119, 119, 119, 1],
]) {
  test(`exact reference boundaries ${counts.join("/")}`, () => {
    let n = 0;
    const pages = counts.map((count, i) => ({
      label: i === 0 ? "iv" : null,
      number: i + 1,
      rawText: Array.from({ length: count }, () => {
        const word = `w${n}`;
        n += 1;
        return word;
      }).join(" "),
    }));
    const actual = chunkPages("a".repeat(64), pages);
    assert.deepEqual(
      actual.map(({ text, firstPage, lastPage }) => ({
        firstPage,
        lastPage,
        text,
      })),
      reference(pages)
    );
    assert.equal(
      actual.map((p) => p.text).join(" "),
      pages
        .map((p) => p.rawText)
        .filter(Boolean)
        .join(" ")
    );
    assert.deepEqual(chunkPages("a".repeat(64), pages), actual);
    assert.equal(new Set(actual.map((p) => p.id)).size, actual.length);
    for (const p of actual) {
      assert.deepEqual(
        p.labels,
        pages
          .filter((x) => x.number >= p.firstPage && x.number <= p.lastPage)
          .map((x) => ({ label: x.label, page: x.number }))
      );
    }
  });
}
