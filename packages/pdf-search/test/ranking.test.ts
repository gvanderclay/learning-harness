import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkPages } from "../src/chunker.ts";
import { normalize } from "../src/embedding.ts";
import { rankPassages } from "../src/index.ts";

test("descending cosine has stable original-passage tie break and bounded top-k", () => {
  const pages = Array.from({ length: 4 }, (_, i) => ({
    label: String(i),
    number: i + 1,
    rawText: Array.from({ length: 120 }, () => "synthetic").join(" "),
  }));
  const passages = chunkPages("b".repeat(64), pages);
  const vector = (a: number, b: number) =>
    normalize(Array.from({ length: 768 }, (_, i) => [a, b][i] ?? 0));
  const vectors = [vector(1, 0), vector(0, 1), vector(2, 0), vector(-1, 0)];
  const hits = rankPassages(passages, vectors, vector(3, 0), 3);
  assert.deepEqual(
    hits.map((hit) => hit.firstPage),
    [1, 3, 2]
  );
  assert.deepEqual(
    hits.map((hit) => hit.score),
    [1, 1, 0]
  );
  assert.equal(hits.length, 3, "none of results removed");
});
