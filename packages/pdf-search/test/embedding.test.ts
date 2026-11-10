import assert from "node:assert/strict";
import { test } from "node:test";
import {
  DOCUMENT_PREFIX,
  embedText,
  normalize,
  QUERY_PREFIX,
} from "../src/embedding.ts";

const vector = Array.from({ length: 768 }, (_, i) => (i === 0 ? 2 : 0));
test("prefix exactly once per raw input, tokenize before inference, normalize pooled output", async () => {
  const seen: string[] = [];
  const engine = {
    calculateInputLength: (s: string) => {
      seen.push(`tokens:${s}`);
      return 20;
    },
    dispose: () => Promise.resolve(),
    embed: async (s: string) => {
      seen.push(s);
      return vector;
    },
  };
  assert.equal((await embedText(engine, "raw", "document"))[0], 1);
  await embedText(engine, "query", "query");
  assert.deepEqual(seen, [
    `tokens:${DOCUMENT_PREFIX}raw`,
    `${DOCUMENT_PREFIX}raw`,
    `tokens:${QUERY_PREFIX}query`,
    `${QUERY_PREFIX}query`,
  ]);
  let calls = 0;
  await assert.rejects(
    embedText(
      {
        ...engine,
        calculateInputLength: () => 2048,
        embed: async () => {
          calls += 1;
          return vector;
        },
      },
      "large",
      "query"
    ),
    /context/u
  );
  assert.equal(calls, 0);
});
test("reject dimensions, nonfinite and zero vectors, do not invent a norm", () => {
  for (const v of [
    [],
    [1],
    new Array(768).fill(0),
    new Array(768).fill(Number.NaN),
    new Array(768).fill(Number.POSITIVE_INFINITY),
  ]) {
    assert.throws(() => normalize(v), /vector/u);
  }
});
test("native work is not interrupted; cancellation observed when it settles", async () => {
  const reached = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const controller = new AbortController();
  const result = embedText(
    {
      calculateInputLength: () => 3,
      dispose: () => Promise.resolve(),
      embed: async () => {
        reached.resolve();
        await release.promise;
        return vector;
      },
    },
    "q",
    "query",
    controller.signal
  );
  const settled = assert.rejects(result, { name: "AbortError" });
  await reached.promise;
  controller.abort();
  release.resolve();
  await settled;
});
