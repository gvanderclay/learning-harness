// usage: node eval2.mjs <minisearch entry> <passages.json> <questions.json> <outDir> name=<docs.f32>,<queries.json> ...
// Runs BM25, dense per model, and fusions on the frozen question set. Writes per-question TSV + summary JSON.
const [, , msPath, pPath, qPath, outDir, ...specs] = process.argv;
const fs = await import('node:fs');
const MiniSearch = (await import(msPath)).default;
const P = JSON.parse(fs.readFileSync(pPath, 'utf8'));
const Qs = JSON.parse(fs.readFileSync(qPath, 'utf8')).questions;
const isRel = (q, p) => (q.rel[p.book] ?? []).some(([lo, hi]) => p.page <= hi && (p.endPage ?? p.page) >= lo);
const N = P.length;

// ---- BM25 (same MiniSearch setup as the earlier run)
const ms = new MiniSearch({ fields: ['text'], storeFields: [] });
ms.addAll(P.map((p, id) => ({ id, text: p.text })));
const bm25 = Qs.map((q) => ms.search(q.q, { prefix: false, fuzzy: false }).map((r) => ({ id: r.id, s: r.score })));
// variant: same, with a small English stop-word list applied to the query and the index
const STOP = new Set('a an and are as at be but by can do does for from how i if in into is it its me my of on one or should so than that the their them then there these they this to too was we what when where which while who why will with without would you your'.split(' '));
const ms2 = new MiniSearch({ fields: ['text'], storeFields: [], processTerm: (t) => { t = t.toLowerCase(); return STOP.has(t) ? null : t; } });
ms2.addAll(P.map((p, id) => ({ id, text: p.text })));
const bm25s = Qs.map((q) => ms2.search(q.q, { prefix: false, fuzzy: false }).map((r) => ({ id: r.id, s: r.score })));

// ---- dense
const dense = {};
for (const spec of specs) {
  const [name, rest] = spec.split('=');
  const [f32, qj] = rest.split(',');
  const b = fs.readFileSync(f32);
  const V = new Float32Array(b.buffer, b.byteOffset, b.length / 4);
  const { q, dim } = JSON.parse(fs.readFileSync(qj, 'utf8'));
  if (V.length !== N * dim) throw new Error(`${name}: ${V.length} != ${N}*${dim}`);
  dense[name] = q.map((qv) => {
    const s = new Float32Array(N);
    for (let i = 0; i < N; i++) { let a = 0; const o = i * dim; for (let j = 0; j < dim; j++) a += qv[j] * V[o + j]; s[i] = a; }
    return [...s.keys()].sort((x, y) => s[y] - s[x]).map((id) => ({ id, s: s[id] }));
  });
}

// ---- fusions (all operate on ranked lists of {id,s})
const K = 60, DEPTH = 100;
const rrfScores = (lists) => {
  const sc = new Map();
  for (const l of lists) l.slice(0, DEPTH).forEach((x, r) => sc.set(x.id, (sc.get(x.id) ?? 0) + 1 / (K + r + 1)));
  return sc;
};
const rrf = (lists) => { const sc = rrfScores(lists); return [...sc.keys()].sort((a, b) => sc.get(b) - sc.get(a)).map((id) => ({ id, s: sc.get(id) })); };
// union of each list's top 3, ordered among themselves by RRF, then the rest of the RRF order
const union3 = (lists) => {
  const sc = rrfScores(lists);
  const u = new Set(lists.flatMap((l) => l.slice(0, 3).map((x) => x.id)));
  const head = [...u].sort((a, b) => sc.get(b) - sc.get(a));
  const tail = [...sc.keys()].filter((id) => !u.has(id)).sort((a, b) => sc.get(b) - sc.get(a));
  return [...head, ...tail].map((id) => ({ id, s: sc.get(id) }));
};
// score-normalised weighted sum: min-max over each list's top DEPTH, absent = 0
const wsum = (lists, ws) => {
  const sc = new Map();
  lists.forEach((l, k) => {
    const top = l.slice(0, DEPTH); if (!top.length) return;
    const hi = top[0].s, lo = top[top.length - 1].s, d = hi - lo || 1;
    for (const x of top) sc.set(x.id, (sc.get(x.id) ?? 0) + ws[k] * (x.s - lo) / d);
  });
  return [...sc.keys()].sort((a, b) => sc.get(b) - sc.get(a)).map((id) => ({ id, s: sc.get(id) }));
};

const methods = { bm25: (qi) => bm25[qi], bm25s: (qi) => bm25s[qi] };
for (const m of Object.keys(dense)) {
  methods[m] = (qi) => dense[m][qi];
  methods[`${m}+bm25 rrf`] = (qi) => rrf([dense[m][qi], bm25[qi]]);
  methods[`${m}+bm25 union3`] = (qi) => union3([dense[m][qi], bm25[qi]]);
  methods[`${m}+bm25 wsum.5`] = (qi) => wsum([dense[m][qi], bm25[qi]], [0.5, 0.5]);
  methods[`${m}+bm25 wsum.7`] = (qi) => wsum([dense[m][qi], bm25[qi]], [0.7, 0.3]);
}
const dn = Object.keys(dense).slice(0, 2);
if (dn.length >= 2) methods[`${dn.join('+')}+bm25 rrf`] = (qi) => rrf([...dn.map((m) => dense[m][qi]), bm25[qi]]);
const m0 = Object.keys(dense)[0];
methods[`${m0}+bm25s rrf`] = (qi) => rrf([dense[m0][qi], bm25s[qi]]);
methods[`${m0}+bm25s union3`] = (qi) => union3([dense[m0][qi], bm25s[qi]]);
methods[`${m0}+bm25s wsum.7`] = (qi) => wsum([dense[m0][qi], bm25s[qi]], [0.7, 0.3]);

// ---- metrics
const answered = Qs.map((q, i) => [q, i]).filter(([q]) => q.type !== 'none');
const types = ['book', 'learner'];
const res = {}, perq = {};
for (const [name, f] of Object.entries(methods)) {
  const rows = [];
  for (const [qi, q] of Qs.entries()) {
    const l = f(qi);
    const ids = l.map((x) => x.id);
    const relIds = q.type === 'none' ? [] : P.map((p, i) => [p, i]).filter(([p]) => isRel(q, p)).map(([, i]) => i);
    const r = q.type === 'none' ? -1 : ids.findIndex((i) => isRel(q, P[i]));
    const rec = relIds.length ? ids.slice(0, 10).filter((i) => isRel(q, P[i])).length / Math.min(10, relIds.length) : null;
    rows.push({ id: q.id, type: q.type, rank: r >= 0 ? r + 1 : null, hit5: r >= 0 && r < 5, rr10: r >= 0 && r < 10 ? 1 / (r + 1) : 0, rec10: rec, top1: l[0]?.s ?? 0,
      top5: ids.slice(0, 5).map((i) => `${P[i].book}:${P[i].page}${q.type !== 'none' && isRel(q, P[i]) ? '*' : ''}`).join(' ') });
  }
  perq[name] = rows;
  const agg = (sel) => { const xs = rows.filter(sel); return { n: xs.length, hit5: xs.filter((x) => x.hit5).length, mrr10: xs.reduce((a, x) => a + x.rr10, 0) / xs.length, rec10: xs.reduce((a, x) => a + x.rec10, 0) / xs.length }; };
  res[name] = { all: agg((x) => x.type !== 'none'), ...Object.fromEntries(types.map((t) => [t, agg((x) => x.type === t)])) };
}

// ---- no-answer: top-1 score separation (dense methods + bm25)
const sep = {};
for (const name of ['bm25', 'bm25s', ...Object.keys(dense)]) {
  const rows = perq[name];
  const pos = rows.filter((x) => x.type !== 'none').map((x) => x.top1), neg = rows.filter((x) => x.type === 'none').map((x) => x.top1);
  let auc = 0; for (const a of pos) for (const b of neg) auc += a > b ? 1 : a === b ? 0.5 : 0; auc /= pos.length * neg.length;
  const sp = [...pos].sort((a, b) => a - b), sn = [...neg].sort((a, b) => a - b);
  const q = (s, p) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  // threshold that keeps all answered except the lowest ~10%; how many no-answer questions fall below it
  const thr = q(sp, 0.1);
  sep[name] = { auc, answered: { min: sp[0], p10: thr, median: q(sp, 0.5), max: sp.at(-1) }, none: { min: sn[0], median: q(sn, 0.5), max: sn.at(-1) },
    noneBelowP10: neg.filter((x) => x < thr).length, nNone: neg.length,
    noneBelowMinAnswered: neg.filter((x) => x < sp[0]).length };
}

fs.writeFileSync(`${outDir}/summary.json`, JSON.stringify({ res, sep }, null, 1));
for (const [name, rows] of Object.entries(perq)) {
  fs.writeFileSync(`${outDir}/perq-${name.replace(/[ +]/g, '_')}.tsv`, 'id\ttype\trank\ttop1score\ttop5\n' + rows.map((x) => `${x.id}\t${x.type}\t${x.rank ?? '-'}\t${x.top1.toFixed(4)}\t${x.top5}`).join('\n') + '\n');
}
// compact matrix: first-relevant rank per question per method
const names = Object.keys(perq);
fs.writeFileSync(`${outDir}/ranks.tsv`, ['id\ttype\t' + names.join('\t'), ...Qs.map((q, i) => `${q.id}\t${q.type}\t` + names.map((n) => perq[n][i].rank ?? '-').join('\t'))].join('\n') + '\n');
const f2 = (x) => x.toFixed(2);
console.log('method | all hit@5 | all MRR@10 | all R@10 | book hit@5 | book MRR | learner hit@5 | learner MRR');
for (const [n, r] of Object.entries(res)) console.log(`${n} | ${r.all.hit5}/${r.all.n} | ${f2(r.all.mrr10)} | ${f2(r.all.rec10)} | ${r.book.hit5}/${r.book.n} | ${f2(r.book.mrr10)} | ${r.learner.hit5}/${r.learner.n} | ${f2(r.learner.mrr10)}`);
console.log('\nno-answer separation by top-1 score');
for (const [n, s] of Object.entries(sep)) console.log(`${n}: AUC ${f2(s.auc)} answered min/p10/med ${s.answered.min.toFixed(3)}/${s.answered.p10.toFixed(3)}/${s.answered.median.toFixed(3)} none min/med/max ${s.none.min.toFixed(3)}/${s.none.median.toFixed(3)}/${s.none.max.toFixed(3)} none<p10 ${s.noneBelowP10}/${s.nNone} none<minAns ${s.noneBelowMinAnswered}/${s.nNone}`);
