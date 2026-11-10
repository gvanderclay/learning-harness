/**
 * MANUAL ONLY — local embedding inference, NO remote provider or network.
 * mise exec -- node packages/pdf-search/scripts/calibrate.ts --no-network <DDIA.pdf> <Xu.pdf> <existing.gguf> <.scratch/tmp/numeric.json>
 * Explicit positional labels belong only to this frozen evaluation, not product identity.
 * Fresh protected private text/vector/model store is deleted even on failure.
 */
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { memoryFolders } from "@learning-harness/sources";
import { MODEL, PdfSemanticSearch } from "../src/index.ts";
import { hashFile } from "../src/model.ts";
import { cleanupCalibration } from "./calibration-cleanup.ts";

interface Question {
  id: string;
  q: string;
  rel: Record<string, [number, number][]>;
  type: "book" | "learner" | "none";
}
const [, , flag, ddia, xu, weights, output, ...extra] = process.argv;
if (
  flag !== "--no-network" ||
  !ddia ||
  !xu ||
  !weights ||
  !output ||
  extra.length
) {
  throw new Error(
    "Usage: calibrate.ts --no-network DDIA.pdf Xu.pdf existing.gguf .scratch/tmp/numeric.json"
  );
}
const privateRoot = resolve(".scratch/tmp");
const outputPath = resolve(output);
const rel = relative(privateRoot, outputPath);
if (
  !rel ||
  rel === ".." ||
  rel.startsWith(`..${sep}`) ||
  resolve(outputPath) === privateRoot
) {
  throw new Error("Numeric output must be under ignored .scratch/tmp/");
}
await mkdir(privateRoot, { mode: 0o700, recursive: true });
if ((await hashFile(weights)) !== MODEL.sha256) {
  throw new Error("Existing weights failed pinned SHA256; no download allowed");
}
const root = await mkdtemp(join(privateRoot, "pdf2-calibration-"));
const storeDirectory = join(root, "pdfs"),
  modelDirectory = join(root, "models");
await mkdir(modelDirectory, { mode: 0o700 });
const protection = { home: root, protectedRoots: [root] };
const folders = memoryFolders();
const paths = [resolve(ddia), resolve(xu)];
await folders.write({ folders: paths.map(dirname) });
const access = { folders, protection };
const search = new PdfSemanticSearch({
  fetcher: () =>
    Promise.reject(new Error("Network prohibited by manual calibration")),
  modelDirectory,
  protection,
  storeDirectory,
});
try {
  await copyFile(weights, join(modelDirectory, MODEL.filename));
  const questionsFile = resolve(
    import.meta.dirname,
    "../../../docs/design/pdf-reading-2026-11-09/questions.json"
  );
  const frozenHash = await hashFile(questionsFile);
  if (
    frozenHash !==
    "22821b13e7b928f9254d6aa10c056fdfb22ce7cb148d1f26624322f102aa313b"
  ) {
    throw new Error("Frozen question bytes changed; refusing calibration");
  }
  const { questions } = JSON.parse(await readFile(questionsFile, "utf8")) as {
    questions: Question[];
  };
  const books: {
    bytes: number;
    cacheHit: boolean;
    firstBuildMs: number;
    passages: number;
  }[] = [];
  for (const path of paths) {
    const start = performance.now();
    const prepared = await search.prepare(path, access);
    const directory = join(storeDirectory, prepared.contentHash);
    const { readdir } = await import("node:fs/promises");
    const files = await readdir(directory);
    let bytes = 0;
    for (const file of files) {
      bytes += (await stat(join(directory, file))).size;
    }
    books.push({
      bytes,
      cacheHit: prepared.cacheHit,
      firstBuildMs: performance.now() - start,
      passages: prepared.passageCount,
    });
  }
  const count = books.reduce((sum, b) => sum + b.passages, 0);
  if (count !== 1219) {
    throw new Error(
      `Passage count regression: ${count}, expected 1219; frozen labels unchanged`
    );
  }
  const rows: {
    id: string;
    type: Question["type"];
    rank: number | null;
    hit5: boolean;
    rr10: number;
    top1: number;
    weak: boolean;
    top10: { book: number; pdfFirst: number; pdfLast: number; score: number }[];
  }[] = [];
  let queryMs = 0;
  let warmCacheHits = 0;
  for (const q of questions) {
    const start = performance.now();
    const combined: {
      book: number;
      hi: number;
      lo: number;
      order: number;
      score: number;
    }[] = [];
    for (const [book, path] of paths.entries()) {
      const result = await search.search(path, access, q.q, 100);
      if (!result.cacheHit) {
        throw new Error("Warm query rebuilt vectors");
      }
      warmCacheHits += 1;
      // No fusion. Sort only by cosine; stable evaluation book/passage order for ties.
      for (const [order, hit] of result.hits.entries()) {
        combined.push({
          book,
          hi: hit.lastPage,
          lo: hit.firstPage,
          order,
          score: hit.score,
        });
      }
    }
    queryMs += performance.now() - start;
    combined.sort(
      (a, b) => b.score - a.score || a.book - b.book || a.order - b.order
    );
    const rank =
      q.type === "none"
        ? -1
        : combined.findIndex((hit) =>
            (q.rel[hit.book === 0 ? "DDIA" : "Xu"] ?? []).some(
              ([lo, hi]) => hit.lo <= hi && hit.hi >= lo
            )
          );
    rows.push({
      hit5: rank >= 0 && rank < 5,
      id: q.id,
      rank: rank < 0 ? null : rank + 1,
      rr10: rank >= 0 && rank < 10 ? 1 / (rank + 1) : 0,
      top1: combined[0]?.score ?? 0,
      top10: combined.slice(0, 10).map((hit) => ({
        book: hit.book,
        pdfFirst: hit.lo,
        pdfLast: hit.hi,
        score: hit.score,
      })),
      type: q.type,
      weak: (combined[0]?.score ?? 0) < 0.7,
    });
  }
  const answered = rows.filter((row) => row.type !== "none"),
    none = rows.filter((row) => row.type === "none");
  const hit5 = answered.filter((row) => row.hit5).length,
    mrr10 = answered.reduce((sum, row) => sum + row.rr10, 0) / answered.length;
  const numeric = {
    books,
    correctWeak: none.filter((row) => row.weak).length,
    dimension: 768,
    falseWeak: answered.filter((row) => row.weak).length,
    frozenHash,
    hit5,
    meanWarmCrossBookQueryMs: queryMs / questions.length,
    minAnswerableScore: Math.min(...answered.map((row) => row.top1)),
    modelBytes: (await stat(weights)).size,
    modelRevision: MODEL.revision,
    modelSha256: MODEL.sha256,
    mrr10,
    passages: count,
    peakRssMiB: process.resourceUsage().maxRSS / 1024,
    rows,
    threshold: 0.7,
    warmCacheHits,
  };
  await mkdir(dirname(outputPath), { mode: 0o700, recursive: true });
  await writeFile(outputPath, `${JSON.stringify(numeric, null, 2)}\n`, {
    mode: 0o600,
  });
  console.log(JSON.stringify({ ...numeric, rows: undefined }));
  if (hit5 < 36 || hit5 > 38 || mrr10 < 0.85 || mrr10 > 0.89) {
    throw new Error(
      "Calibration regression alarm; stop and diagnose. Frozen labels unchanged."
    );
  }
} finally {
  await cleanupCalibration(root, () => search.dispose());
}
