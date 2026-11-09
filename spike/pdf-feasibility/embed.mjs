// Step 0 item 1: embed passages and the frozen questions with node-llama-cpp (Metal),
// writing the same files as docs/design/pdf-reading-2026-11-09/scripts/llembed.mjs so
// eval2.mjs scores them unchanged.
//
// usage: node embed.mjs <model.gguf> <passages.json> <questions.json> <name> <outDir> <docPrefix> <queryPrefix>
//
// Vectors are L2-normalised here: eval2.mjs scores by dot product, and llama-server's
// /v1/embeddings (the reference run) returns normalised vectors, while node-llama-cpp
// returns the raw pooled output.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { getLlama } from "node-llama-cpp";

const [, , modelPath, pPath, qPath, name, outDir, docPrefix, queryPrefix] =
  process.argv;
const P = JSON.parse(fs.readFileSync(pPath, "utf8"));
const Qs = JSON.parse(fs.readFileSync(qPath, "utf8")).questions;

const footprintMB = () => {
  try {
    const out = execFileSync("/usr/bin/footprint", ["-p", String(process.pid)], {
      encoding: "utf8",
    });
    const m = out.match(/Footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
    return m ? Number(m[1]) * { GB: 1024, KB: 1 / 1024, MB: 1 }[m[2]] : 0;
  } catch {
    return 0;
  }
};
const rssMB = () => process.memoryUsage().rss / 1024 / 1024;
let peakFp = 0;
let peakRss = 0;
const sample = () => {
  peakFp = Math.max(peakFp, footprintMB());
  peakRss = Math.max(peakRss, rssMB());
};

const normalise = (v) => {
  let n = 0;
  for (const x of v) n += x * x;
  n = Math.sqrt(n) || 1;
  return v.map((x) => x / n);
};

const tLoad = performance.now();
const llama = await getLlama({ gpu: "metal" });
const model = await llama.loadModel({ gpuLayers: "max", modelPath });
const ctx = await model.createEmbeddingContext({ contextSize: 2048 });
const loadS = (performance.now() - tLoad) / 1000;
const embed = async (text) =>
  normalise((await ctx.getEmbeddingFor(text)).vector);

const warm = await embed("warmup");
const dim = warm.length;
sample();

const V = new Float32Array(P.length * dim);
const perBook = {};
let maxTokens = 0;
const t0 = performance.now();
for (let i = 0; i < P.length; i++) {
  const t = performance.now();
  const text = docPrefix + P[i].text;
  maxTokens = Math.max(maxTokens, ctx.calculateInputLength(text));
  V.set(await embed(text), i * dim);
  perBook[P[i].book] =
    (perBook[P[i].book] ?? 0) + (performance.now() - t) / 1000;
  if (i % 50 === 0) sample();
}
const docsS = (performance.now() - t0) / 1000;
sample();

const qp = queryPrefix.replace(/\\n/g, "\n");
const t1 = performance.now();
const q = [];
for (const x of Qs) q.push(await embed(qp + x.q));
const perQueryMs = (performance.now() - t1) / Qs.length;
sample();

let nan = 0;
for (const x of V) if (!Number.isFinite(x)) nan++;
const stats = {
  batch: 1,
  docsS,
  gpu: llama.gpu,
  loadS,
  maxPassageTokens: maxTokens,
  maxRssMB: process.resourceUsage().maxRSS / 1024,
  nan,
  perBookS: perBook,
  perQueryMs,
  peakFootprintMB: peakFp,
  peakRssMB: peakRss,
};
fs.writeFileSync(`${outDir}/${name}.f32`, Buffer.from(V.buffer));
fs.writeFileSync(
  `${outDir}/q-${name}.json`,
  JSON.stringify({ dim, key: name, q, stats })
);
console.log(name, JSON.stringify({ dim, ...stats }));
await ctx.dispose();
await model.dispose();
await llama.dispose();
