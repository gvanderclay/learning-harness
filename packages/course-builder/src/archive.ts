import { createHash, randomUUID } from "node:crypto";
import { createReadStream, type Stats } from "node:fs";
import {
  chmod,
  lstat,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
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
  exists,
  learningRoot,
  optionalText,
  privateDirectory,
  sha256,
  syncDirectory,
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
  /^(?:(?:auth|oauth|credentials?|(?:access[._-]|refresh[._-])?tokens?|secrets?)(?:\.(?:json|ya?ml|toml|env|txt))?|id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|(?:private|secret)[._-]key(?:\.[^.]+)?|.*\.(?:pem|p12|pfx|jks|keystore))$/iu;

export const MAX_SOURCE_FILE_BYTES = 128 * 1024 * 1024;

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
  if (await exists(target)) {
    await chmod(target, 0o600);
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
  const text = kind === "text" ? data.toString("utf8") : "";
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
export async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}
async function copyFile(
  root: string,
  canonical: string,
  path: string,
  source: Source
): Promise<{ file: ArchiveFile; data: Buffer }> {
  const temp = join(root, "archive/files", `${randomUUID()}.tmp`);
  const handle = await open(temp, "wx", 0o600);
  const hashState = createHash("sha256");
  let bytes = 0;
  try {
    try {
      for await (const chunk of createReadStream(canonical)) {
        bytes += chunk.length;
        if (bytes > MAX_SOURCE_FILE_BYTES) {
          throw Object.assign(new Error("file grew past size limit"), {
            code: "EFBIG",
          });
        }
        hashState.update(chunk);
        await handle.writeFile(chunk);
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
    const hash = hashState.digest("hex");
    const target = join(root, "archive/files", hash);
    if (await exists(target)) {
      await chmod(target, 0o600);
      if ((await hashFile(target)) !== hash) {
        throw new Error(`Corrupt archive file: ${target}`);
      }
      source.reused += 1;
    } else {
      await rename(temp, target);
      await syncDirectory(join(root, "archive/files"));
      source.copied += 1;
    }
    // Decoding/extraction is bounded by MAX_SOURCE_FILE_BYTES; copy/hash never
    // buffers a source or decodes an archived file just to test its existence.
    const data = await readFile(target);
    const file = describeFile(path, data, hash);
    source.files.push(file);
    return { data, file };
  } finally {
    await rm(temp, { force: true });
  }
}
interface WalkContext {
  appPdfDirectory: string;
  boundary: string;
  denied: (path: string) => boolean;
  inspectOnly?: boolean;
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
  if (basename(named).startsWith(".") || basename(canonical).startsWith(".")) {
    return "hidden file or folder";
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
  try {
    await visitEntry(context, named, path, ancestors);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code && ["ENOENT", "EACCES", "EPERM", "EFBIG"].includes(code)) {
      context.source.skipped.push({
        path: path || basename(named),
        reason: `unreadable, vanished or too large (${code})`,
      });
      return;
    }
    throw error;
  }
}
async function visitEntry(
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
        (segment) =>
          segment.startsWith(".") ||
          isDiscoveryNoise(segment, true) ||
          CREDENTIAL_NAME.test(segment)
      )
    ) {
      reason = "symlink enters a hidden, sensitive or noisy folder";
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
  if (targetInfo.size > MAX_SOURCE_FILE_BYTES) {
    context.source.skipped.push({
      path,
      reason: `file exceeds ${MAX_SOURCE_FILE_BYTES.toLocaleString("en-US")}-byte copy limit`,
    });
    return;
  }
  if (context.inspectOnly) {
    context.source.files.push({
      hash: await hashFile(canonical),
      path,
    } as ArchiveFile);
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
export async function validateSourceNames(
  originals: readonly string[]
): Promise<void> {
  for (const original of originals) {
    const name = basename(resolve(original));
    let directory = false;
    try {
      directory = (await stat(original)).isDirectory();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
    if (
      name.startsWith(".") ||
      CREDENTIAL_NAME.test(name) ||
      isDiscoveryNoise(name, directory)
    ) {
      throw new Error(`Source refused by its own name: ${original}`);
    }
  }
}
export async function archiveSources(
  root: string,
  originals: readonly string[],
  options: { appPdfDirectory?: string; home?: string } = {}
): Promise<{ sources: Source[]; pdfs: Map<string, PdfEntry> }> {
  await validateSourceNames(originals);
  const home = options.home ?? homedir();
  const defaults = defaultAppPaths(home);
  const denied = deniedCheck({
    home,
    protectedRoots: [dirname(defaults.credentialsFile)],
  });
  const appPdfDirectory = options.appPdfDirectory ?? defaults.pdfStoreDirectory;
  // Validate every source before copying any bytes, even when a later source
  // overlaps storage. The root exists before canonical containment checks.
  await learningRoot(root);
  const prepared: {
    namedRoot: string;
    realRoot: string;
    directory: boolean;
  }[] = [];
  for (const original of originals) {
    const namedRoot = resolve(original);
    const realRoot = await realpath(namedRoot);
    if (contains(realRoot, root) || contains(root, realRoot)) {
      throw new Error(`Source overlaps the learning folder: ${namedRoot}`);
    }
    const info = await stat(realRoot);
    const dummy: WalkContext = {
      appPdfDirectory,
      boundary: info.isDirectory() ? realRoot : dirname(realRoot),
      denied,
      pdfs: new Map(),
      realRoot,
      root,
      source: {} as Source,
    };
    const reason = skipReason(dummy, namedRoot, realRoot, info, new Set());
    if (reason) {
      throw new Error(`Source refused: ${namedRoot}: ${reason}`);
    }
    prepared.push({ directory: info.isDirectory(), namedRoot, realRoot });
  }
  await privateDirectory(join(root, "archive"));
  await Promise.all(
    ["files", "sources", "pdf-text", "web"].map((name) =>
      privateDirectory(join(root, "archive", name))
    )
  );
  const pdfs = new Map<string, PdfEntry>();
  const sources: Source[] = [];
  for (const { namedRoot, realRoot, directory } of prepared) {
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
export async function sourceDifferences(
  sources: readonly Source[],
  root: string
): Promise<string[]> {
  const defaults = defaultAppPaths(homedir());
  const denied = deniedCheck({
    home: homedir(),
    protectedRoots: [root, dirname(defaults.credentialsFile)],
  });
  const differences: string[] = [];
  for (const original of sources) {
    const observed = { ...original, files: [], skipped: [] } as Source;
    try {
      const realRoot = await realpath(original.original);
      const directory = (await stat(realRoot)).isDirectory();
      await visit(
        {
          appPdfDirectory: "",
          boundary: directory ? realRoot : dirname(realRoot),
          denied,
          inspectOnly: true,
          pdfs: new Map(),
          realRoot,
          root,
          source: observed,
        },
        original.original,
        directory ? "" : basename(original.original),
        new Set()
      );
      const inventory = (source: Source) =>
        JSON.stringify(
          source.files
            .map((f) => ({ hash: f.hash, path: f.path }))
            .sort((a, b) => a.path.localeCompare(b.path))
        );
      if (inventory(original) !== inventory(observed)) {
        differences.push(
          `Sources on disk differ from the saved copy: ${original.original}. This build uses the saved copy.`
        );
      }
    } catch (error) {
      differences.push(
        `Cannot compare source on disk: ${original.original} (${String(error)}). This build uses the saved copy.`
      );
    }
  }
  return differences;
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
