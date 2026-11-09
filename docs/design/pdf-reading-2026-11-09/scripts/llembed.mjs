// usage: node llembed.mjs <baseUrl> <passages.json> <questions.json> <name> <outDir> <docPrefix> <queryPrefix> [batch] [serverPid]
// Embeds all passages and the frozen questions through a llama-server /v1/embeddings endpoint.
// Records wall time and, if serverPid is given, peak physical footprint of the server (via /usr/bin/footprint).
const [, , base, pPath, qPath, name, outDir, docPrefix, queryPrefix, batchArg, pid] = process.argv;
const fs = await import('node:fs');
const { execFileSync } = await import('node:child_process');
const P = JSON.parse(fs.readFileSync(pPath, 'utf8'));
const Qs = JSON.parse(fs.readFileSync(qPath, 'utf8')).questions;
const BATCH = Number(batchArg ?? 16);
const qp = queryPrefix.replace(/\\n/g, '\n');
const embed = async (texts) => {
  const r = await fetch(`${base}/v1/embeddings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ input: texts, encoding_format: 'float' }) });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  const j = await r.json();
  return j.data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
};
const fp = () => {
  if (!pid) return 0;
  try {
    const out = execFileSync('/usr/bin/footprint', ['-p', pid], { encoding: 'utf8' });
    const m = out.match(/Footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
    return m ? Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]] : 0;
  } catch { return 0; }
};
const rss = () => { if (!pid) return 0; try { return Number(execFileSync('ps', ['-o', 'rss=', '-p', pid], { encoding: 'utf8' }).trim()) / 1024; } catch { return 0; } };
let peakFp = fp(), peakRss = rss();
const warm = await embed(['warmup']);
const dim = warm[0].length;
const V = new Float32Array(P.length * dim);
const t0 = performance.now();
for (let i = 0; i < P.length; i += BATCH) {
  const e = await embed(P.slice(i, i + BATCH).map((p) => docPrefix + p.text));
  e.forEach((v, j) => V.set(v, (i + j) * dim));
  if ((i / BATCH) % 10 === 0) { peakFp = Math.max(peakFp, fp()); peakRss = Math.max(peakRss, rss()); }
}
const docsS = (performance.now() - t0) / 1000;
peakFp = Math.max(peakFp, fp()); peakRss = Math.max(peakRss, rss());
const t1 = performance.now();
const q = [];
for (const x of Qs) q.push((await embed([qp + x.q]))[0]);
const perQueryMs = (performance.now() - t1) / Qs.length;
let nan = 0; for (const x of V) if (!Number.isFinite(x)) nan++;
fs.writeFileSync(`${outDir}/${name}.f32`, Buffer.from(V.buffer));
fs.writeFileSync(`${outDir}/q-${name}.json`, JSON.stringify({ key: name, dim, q, stats: { docsS, perQueryMs, peakFootprintMB: peakFp, peakRssMB: peakRss, batch: BATCH, nan } }));
console.log(name, JSON.stringify({ dim, docsS: docsS.toFixed(1), perQueryMs: perQueryMs.toFixed(1), peakFootprintMB: peakFp.toFixed(0), peakRssMB: peakRss.toFixed(0), nan }));
