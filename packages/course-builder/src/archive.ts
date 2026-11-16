import type { Stats } from "node:fs";
import { lstat, readdir, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import {
  deniedCheck,
  isDiscoveryNoise,
  openPdfBytes,
  type PdfEntry,
  storedPdf,
  validPdfEntry,
} from "@learning-harness/sources";
import { defaultAppPaths } from "@learning-harness/storage";
import { type ArchiveFile, type Source, SourceSchema } from "./schema.ts";
import {
  atomicWrite,
  optionalText,
  privateDirectory,
  sha256,
  writeJson,
} from "./storage.ts";
import { headingsOf, sizeOf } from "./units.ts";

const contains = (path: string, root: string) => {
  const rel = relative(root, path);
  return (
    rel === "" ||
    !(rel === ".." || rel.startsWith(`..${sep}`) || resolve(root, rel) !== path)
  );
};
/** Extra builder copy protection, not a change to tutor authorization. Existing
 * .env/home-path and litter rules below are imported, never duplicated. */
const CREDENTIAL_NAME =
  /^(?:(?:credentials?|auth|secrets?)(?:[._-].*)?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|.*\.(?:pem|key|p12|pfx))$/iu;

export async function loadPdf(path: string): Promise<PdfEntry> {
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  if (!validPdfEntry(raw)) {
    throw new Error(`Invalid or unsupported PDF text store: ${path}`);
  }
  return raw;
}
async function ensurePdf(
  root: string,
  app: string,
  hash: string,
  data: Uint8Array,
  source: Source
): Promise<PdfEntry> {
  const target = join(root, "archive/pdf-text", hash, "text.json");
  if ((await optionalText(target)) !== undefined) {
    source.pdfReused += 1;
    return loadPdf(target);
  }
  const existing = join(app, hash, "text.json");
  const cached = await optionalText(existing);
  if (cached !== undefined) {
    let entry: unknown;
    try {
      entry = JSON.parse(cached);
    } catch {
      entry = undefined;
    }
    if (validPdfEntry(entry)) {
      await atomicWrite(target, `${JSON.stringify(entry)}\n`);
      source.pdfReused += 1;
      return entry;
    }
    // Like storedPdf's own invalid-cache rebuild, incompatible app data is a
    // cache miss. Rebuild only our archive; never repair the owner's app store.
  }
  // PdfLibrary requires tutor allowed-folder authorization. The lower-level
  // byte store has no policy object and is the supported model-free seam.
  return storedPdf(
    join(root, "archive/pdf-text"),
    hash,
    new Uint8Array(data),
    openPdfBytes
  );
}
function describeFile(path: string, data: Buffer, hash: string): ArchiveFile {
  let kind: ArchiveFile["kind"] = "text";
  if (extname(path).toLowerCase() === ".pdf") {
    kind = "pdf";
  } else if (data.subarray(0, 8192).includes(0)) {
    kind = "binary";
  }
  const text = data.toString("utf8");
  return {
    archivePath: `files/${hash}`,
    hash,
    headings: kind === "text" ? headingsOf(text) : [],
    kind,
    lines: kind === "text" ? text.split("\n").length : 0,
    path,
    size:
      kind === "text"
        ? sizeOf(text, data.length)
        : { bytes: data.length, tokens: 0, words: 0 },
  };
}
async function copyFile(
  root: string,
  canonical: string,
  path: string,
  source: Source
): Promise<{ file: ArchiveFile; data: Buffer }> {
  const data = await readFile(canonical);
  const hash = sha256(data);
  const target = join(root, "archive/files", hash);
  if ((await optionalText(target)) === undefined) {
    await atomicWrite(target, data);
    source.copied += 1;
  } else {
    if (sha256(await readFile(target)) !== hash) {
      throw new Error(`Corrupt archive file: ${target}`);
    }
    source.reused += 1;
  }
  const file = describeFile(path, data, hash);
  source.files.push(file);
  return { data, file };
}
interface WalkContext {
  appPdfDirectory: string;
  boundary: string;
  denied: (path: string) => boolean;
  pdfs: Map<string, PdfEntry>;
  realRoot: string;
  root: string;
  source: Source;
}
function skipReason(
  context: WalkContext,
  named: string,
  canonical: string,
  info: Stats,
  ancestors: ReadonlySet<string>
): string | undefined {
  if (!contains(canonical, context.boundary)) {
    return "symlink leaves the given folder";
  }
  if (
    context.denied(named) ||
    context.denied(canonical) ||
    CREDENTIAL_NAME.test(basename(named)) ||
    CREDENTIAL_NAME.test(basename(canonical))
  ) {
    return "sensitive name or location";
  }
  if (
    isDiscoveryNoise(basename(named), info.isDirectory()) ||
    isDiscoveryNoise(basename(canonical), info.isDirectory())
  ) {
    return "OS, git, vendor or cache litter";
  }
  if (
    info.isDirectory() &&
    (basename(named).startsWith(".") || basename(canonical).startsWith("."))
  ) {
    return "hidden folder";
  }
  if (info.isDirectory() && ancestors.has(canonical)) {
    return "symlink cycle";
  }
  if (!(info.isDirectory() || info.isFile())) {
    return "not a regular file";
  }
}
async function visit(
  context: WalkContext,
  named: string,
  path: string,
  ancestors: ReadonlySet<string>
): Promise<void> {
  const info = await lstat(named);
  let canonical: string;
  try {
    canonical = await realpath(named);
  } catch (error) {
    if (
      info.isSymbolicLink() &&
      (error as NodeJS.ErrnoException).code === "ENOENT"
    ) {
      context.source.skipped.push({ path, reason: "broken symlink" });
      return;
    }
    throw error;
  }
  const targetInfo = info.isSymbolicLink() ? await stat(canonical) : info;
  let reason = skipReason(context, named, canonical, targetInfo, ancestors);
  if (!reason && info.isSymbolicLink()) {
    const segments = relative(context.realRoot, canonical)
      .split(sep)
      .slice(0, -1);
    if (
      segments.some(
        (segment) => segment.startsWith(".") || isDiscoveryNoise(segment, true)
      )
    ) {
      reason = "symlink enters a hidden or noisy folder";
    }
  }
  if (reason) {
    context.source.skipped.push({ path: path || basename(named), reason });
    return;
  }
  if (targetInfo.isDirectory()) {
    const next = new Set([...ancestors, canonical]);
    const names = (await readdir(canonical)).sort();
    for (const name of names) {
      await visit(
        context,
        join(canonical, name),
        path ? `${path}/${name}` : name,
        next
      );
    }
    return;
  }
  const { file, data } = await copyFile(
    context.root,
    canonical,
    path,
    context.source
  );
  if (file.kind === "pdf") {
    context.pdfs.set(
      file.hash,
      await ensurePdf(
        context.root,
        context.appPdfDirectory,
        file.hash,
        data,
        context.source
      )
    );
  }
}
export async function archiveSources(
  root: string,
  originals: readonly string[],
  options: { appPdfDirectory?: string; home?: string } = {}
): Promise<{ sources: Source[]; pdfs: Map<string, PdfEntry> }> {
  const home = options.home ?? homedir();
  const defaults = defaultAppPaths(home);
  const denied = deniedCheck({
    home,
    protectedRoots: [dirname(defaults.credentialsFile)],
  });
  const appPdfDirectory = options.appPdfDirectory ?? defaults.pdfStoreDirectory;
  await privateDirectory(root);
  await privateDirectory(join(root, "archive"));
  await Promise.all(
    ["files", "sources", "pdf-text", "web"].map((name) =>
      privateDirectory(join(root, "archive", name))
    )
  );
  const pdfs = new Map<string, PdfEntry>();
  const sources: Source[] = [];
  for (const original of originals) {
    const namedRoot = resolve(original);
    if (denied(namedRoot)) {
      throw new Error(`Sensitive source refused: ${namedRoot}`);
    }
    const realRoot = await realpath(namedRoot);
    if (denied(realRoot)) {
      throw new Error(`Sensitive source refused: ${namedRoot}`);
    }
    const directory = (await stat(realRoot)).isDirectory();
    const source: Source = {
      copied: 0,
      copiedAt: new Date().toISOString(),
      files: [],
      id: "",
      original: namedRoot,
      pdfReused: 0,
      reused: 0,
      skipped: [],
      version: 1,
    };
    await visit(
      {
        appPdfDirectory,
        boundary: directory ? realRoot : dirname(realRoot),
        denied,
        pdfs,
        realRoot,
        root,
        source,
      },
      namedRoot,
      directory ? "" : basename(namedRoot),
      new Set()
    );
    source.id = `s-${sha256(JSON.stringify([namedRoot, source.files.map((file) => [file.path, file.hash])])).slice(0, 20)}`;
    await writeJson(
      join(root, "archive/sources", `${source.id}.json`),
      SourceSchema,
      source
    );
    sources.push(source);
  }
  return { pdfs, sources };
}
export async function archiveText(
  root: string,
  file: ArchiveFile
): Promise<string> {
  // Manifest paths are not trusted as host paths. Recompute the location by hash.
  const data = await readFile(join(root, "archive/files", file.hash));
  if (sha256(data) !== file.hash) {
    throw new Error(`Corrupt archive file: ${file.path}`);
  }
  return data.toString("utf8");
}
