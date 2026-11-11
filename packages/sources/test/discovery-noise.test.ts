import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  type FolderSource,
  type SourceReadDetails,
  sourceTools,
} from "../src/index.ts";

const PROTECTED_LOCATION = /protected location/u;
const OUTSIDE_ALLOWED_FOLDERS = /outside the allowed folders/u;

interface Fixture {
  readonly allowed: string;
  readonly app: string;
  readonly filteredRoot: string;
  readonly home: string;
  readonly kinds: string;
  readonly limits: string;
  readonly noiseOnly: string;
  readonly noiseRoot: string;
  readonly outside: string;
  readonly usefulRoot: string;
}

async function put(
  root: string,
  relativePath: string,
  data: string | Uint8Array
): Promise<void> {
  const path = join(root, relativePath);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data);
}

async function fixture(): Promise<Fixture> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "sources-noise-")));
  const allowed = join(home, "allowed");
  const app = join(home, "app-private");
  const outside = join(home, "outside");
  const kinds = join(home, "kinds");
  const limits = join(home, "limits");
  const noiseOnly = join(home, "only-noise");
  const noiseRoot = join(home, "noise-root");
  const usefulRoot = join(home, "useful-root");
  const filteredRoot = join(home, ".cache");
  await Promise.all([
    put(allowed, ".DS_STORE", "needle in OS file\n"),
    put(allowed, "Thumbs.DB", "needle in thumbs\n"),
    put(allowed, "Desktop.INI", "needle in desktop ini\n"),
    put(allowed, "._AppleDouble.pdf", "needle in apple double\n"),
    put(allowed, "._apple-double/keep.txt", "needle\n"),
    put(
      allowed,
      ".git/config",
      '[remote "origin"]\n\turl = https://example.com/notes.git\n'
    ),
    put(allowed, ".git/HEAD", "ref: refs/heads/main\n"),
    put(allowed, ".gitignore", "Reference/\n*.pdf\n"),
    put(allowed, ".gitattributes", "* text=auto\n"),
    put(allowed, ".gitmodules", '[submodule "x"]\n'),
    put(allowed, ".gitkeep", ""),
    put(allowed, ".env", "SECRET=noise\n"),
    put(allowed, "node_modules/left-pad/index.js", "needle in node_modules\n"),
    put(allowed, "Library/Caches/app.db", "needle in library\n"),
    put(allowed, ".Trash/old.txt", "needle in trash\n"),
    put(allowed, ".hg/store", "needle in hg\n"),
    put(allowed, ".svn/entries", "needle in svn\n"),
    put(allowed, "__pycache__/mod.pyc", "needle in pycache\n"),
    put(allowed, ".cache/bundle.md", "needle in cache\n"),
    put(allowed, ".pytest_cache/v/cache/nodeids", "needle\n"),
    put(allowed, ".mypy_cache/meta.json", "needle\n"),
    put(allowed, ".ruff_cache/0.1/x", "needle\n"),
    put(allowed, ".venv/bin/python", "needle\n"),
    put(allowed, ".next/build-manifest.json", "needle\n"),
    put(allowed, ".nuxt/manifest.json", "needle\n"),
    put(allowed, ".build/out.o", "needle\n"),
    put(allowed, ".github/workflows/ci.yml", "name: ci\non: push\n"),
    put(allowed, "Reference/book.pdf", "%PDF-1.4\n%synthetic\n"),
    put(allowed, "notes.md", "needle in notes\n"),
    put(allowed, "pnpm-lock.yaml", "lockfileVersion: 9\n"),
    put(allowed, ".notes.txt", "needle in hidden notes\n"),
    put(allowed, ".config/settings.json", '{"theme":"light"}\n'),
    put(allowed, "build/output.txt", "needle in build\n"),
    put(allowed, "dist/bundle.js", "needle in dist\n"),
    put(allowed, "target/debug/app", "needle in target\n"),
    put(allowed, "nested/.DS_Store", "needle\n"),
    put(allowed, "nested/._resource", "needle\n"),
    put(allowed, "nested/.cache/inner.md", "needle in nested cache\n"),
    put(allowed, "nested/.git/config", "needle in nested git\n"),
    put(allowed, "nested/repo/.git", "gitdir: ../../.git/worktrees/repo\n"),
    put(allowed, "nested/repo/tracked.md", "needle in tracked\n"),
    put(kinds, ".cache", "needle in cache file\n"),
    put(kinds, "node_modules", "needle in node_modules file\n"),
    put(kinds, "Library", "needle in Library file\n"),
    put(kinds, ".venv", "needle in venv file\n"),
    put(kinds, "normal.md", "needle in normal file\n"),
    put(limits, ".DS_STORE", "noise\n"),
    put(limits, "a.md", "alpha\n"),
    put(limits, "b.md", "beta\n"),
    put(limits, "desktop.ini", "noise\n"),
    put(limits, "Thumbs.db", "noise\n"),
    put(noiseOnly, ".DS_STORE", "noise\n"),
    put(noiseOnly, ".cache/inner.md", "noise\n"),
    put(noiseRoot, ".cache/noise.md", "needle in noise root\n"),
    put(noiseRoot, ".DS_STORE", "noise\n"),
    put(usefulRoot, "useful.md", "needle in useful root\n"),
    put(filteredRoot, "inside.txt", "hidden root contents\n"),
    put(outside, "private.md", "outside\n"),
    put(app, "credentials.json", "{}\n"),
  ]);
  await symlink(join(outside, "private.md"), join(allowed, "escape.md"));
  return {
    allowed,
    app,
    filteredRoot,
    home,
    kinds,
    limits,
    noiseOnly,
    noiseRoot,
    outside,
    usefulRoot,
  };
}

const allow = (...folders: string[]): FolderSource => ({
  read: () => Promise.resolve({ folders, ok: true }),
  write: () => Promise.reject(new Error("read-only fixture")),
});

function tools(f: Fixture, folders: FolderSource) {
  const list = sourceTools({
    folders,
    protection: { home: f.home, protectedRoots: [f.app] },
  });
  return (name: string) => {
    const tool = list.find((candidate) => candidate.name === name);
    assert.ok(tool, name);
    return (params: Record<string, unknown>) =>
      tool.execute("call", params as never);
  };
}

function text(result: { content: readonly { type: string }[] }): string {
  const [first] = result.content;
  return first && "text" in first ? String(first.text) : "";
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort((a, b) =>
    a.toLowerCase().localeCompare(b.toLowerCase())
  );
}

/** Strip a trailing notice so limit-reached wording does not hide the result body. */
function body(value: string): string {
  return value.split("\n\n[")[0] ?? "";
}

test("ls hides OS, Git and cache noise but keeps real material", async () => {
  const f = await fixture();
  const ls = tools(f, allow(f.allowed))("ls");
  const result = await ls({ path: f.allowed });
  const listed = text(result);
  const lines = listed.split("\n");
  assert.deepEqual(lines, sorted(lines));
  assert.deepEqual(lines, [
    ".config/",
    ".github/",
    ".notes.txt",
    "build/",
    "dist/",
    "nested/",
    "notes.md",
    "pnpm-lock.yaml",
    "Reference/",
    "target/",
  ]);
  const details = result.details as SourceReadDetails;
  assert.deepEqual(details.source, {
    target: f.allowed,
    text: listed,
    tool: "ls",
  });
  const nested = text(await ls({ path: join(f.allowed, "nested") }));
  assert.deepEqual(nested.split("\n"), ["repo/"]);
  assert.equal(
    text(await ls({ path: join(f.allowed, "nested", "repo") })),
    "tracked.md"
  );
});

test("find hides noise at every depth and keeps real material", async () => {
  const f = await fixture();
  const find = tools(f, allow(f.allowed))("find");
  const found = text(await find({ path: f.allowed, pattern: "*" }));
  const files = found.split("\n");
  assert.deepEqual(
    sorted(files),
    sorted([
      ".config/settings.json",
      ".github/workflows/ci.yml",
      ".notes.txt",
      "Reference/book.pdf",
      "build/output.txt",
      "dist/bundle.js",
      "nested/repo/tracked.md",
      "notes.md",
      "pnpm-lock.yaml",
      "target/debug/app",
    ])
  );
  // The synthetic .gitignore names Reference/ and *.pdf; discovery must not parse it.
  assert.equal(
    text(await find({ path: f.allowed, pattern: "*.pdf" })),
    "Reference/book.pdf"
  );
  assert.equal(
    text(await find({ path: f.allowed, pattern: "**/*.yml" })),
    ".github/workflows/ci.yml"
  );
});

test("directory grep hides noise matches and keeps real ones", async () => {
  const f = await fixture();
  const grep = tools(f, allow(f.allowed))("grep");
  const found = text(await grep({ path: f.allowed, pattern: "needle" }));
  const lines = found.split("\n");
  assert.deepEqual(
    sorted(lines),
    sorted([
      ".notes.txt:1: needle in hidden notes",
      "build/output.txt:1: needle in build",
      "dist/bundle.js:1: needle in dist",
      "nested/repo/tracked.md:1: needle in tracked",
      "notes.md:1: needle in notes",
      "target/debug/app:1: needle in target",
    ])
  );
  // An explicit cache root is still searchable; the filter is discovery, not access.
  assert.equal(
    text(await grep({ path: join(f.allowed, ".cache"), pattern: "needle" })),
    "bundle.md:1: needle in cache"
  );
});

test("ls filters before its entry limit and does not warn falsely", async () => {
  const f = await fixture();
  const ls = tools(f, allow(f.limits))("ls");
  assert.equal(text(await ls({ limit: 2, path: f.limits })), "a.md\nb.md");
  assert.equal(
    text(await ls({ limit: 1, path: f.limits })),
    "a.md\n\n[Truncated: 1 entries limit]"
  );
});

test("find and grep do not let noise spend the result limit", async () => {
  const f = await fixture();
  const noiseFirst = tools(f, allow(f.noiseRoot, f.usefulRoot));
  assert.equal(
    body(text(await noiseFirst("find")({ limit: 1, pattern: "*.md" }))),
    join(f.usefulRoot, "useful.md")
  );
  assert.equal(
    body(text(await noiseFirst("grep")({ limit: 1, pattern: "needle" }))),
    `${join(f.usefulRoot, "useful.md")}:1: needle in useful root`
  );
  const noiseLast = tools(f, allow(f.usefulRoot, f.noiseRoot));
  assert.equal(
    body(text(await noiseLast("find")({ limit: 2, pattern: "*.md" }))),
    join(f.usefulRoot, "useful.md")
  );
  assert.equal(
    body(text(await noiseLast("grep")({ limit: 2, pattern: "needle" }))),
    `${join(f.usefulRoot, "useful.md")}:1: needle in useful root`
  );
});

test("directory-only exclusions do not hide files with the same name", async () => {
  const f = await fixture();
  const listed = text(await tools(f, allow(f.kinds))("ls")({ path: f.kinds }));
  assert.deepEqual(
    sorted(listed.split("\n")),
    sorted([".cache", ".venv", "Library", "node_modules", "normal.md"])
  );
  const found = text(
    await tools(f, allow(f.kinds))("find")({ path: f.kinds, pattern: "*" })
  );
  assert.deepEqual(
    sorted(found.split("\n")),
    sorted([".cache", ".venv", "Library", "node_modules", "normal.md"])
  );
});

test("allowed-root ls is unchanged when a root looks like noise", async () => {
  const f = await fixture();
  assert.equal(
    text(await tools(f, allow(f.filteredRoot))("ls")({})),
    `Allowed folders:\n${f.filteredRoot}`
  );
});

test("explicit reads and named-file grep still reach guarded Git files", async () => {
  const f = await fixture();
  const call = tools(f, allow(f.allowed));
  assert.equal(
    text(await call("read")({ path: join(f.allowed, ".git", "config") })),
    '[remote "origin"]\n\turl = https://example.com/notes.git\n'
  );
  assert.equal(
    text(await call("read")({ path: join(f.allowed, ".gitignore") })),
    "Reference/\n*.pdf\n"
  );
  assert.equal(
    text(
      await call("grep")({
        path: join(f.allowed, ".git", "config"),
        pattern: "url",
      })
    ),
    "config:2: \turl = https://example.com/notes.git"
  );
  assert.equal(
    text(
      await call("grep")({
        path: join(f.allowed, ".gitignore"),
        pattern: "Reference",
      })
    ),
    ".gitignore:1: Reference/"
  );
});

test("an all-noise directory keeps the existing empty wording", async () => {
  const f = await fixture();
  assert.equal(
    text(await tools(f, allow(f.noiseOnly))("ls")({ path: f.noiseOnly })),
    "Directory is empty"
  );
});

test("discovery filtering does not weaken access controls", async () => {
  const f = await fixture();
  const notes = tools(f, allow(f.allowed));
  const env = await notes("read")({ path: join(f.allowed, ".env") });
  assert.equal(env.isError, true);
  assert.match(text(env), PROTECTED_LOCATION);
  const escaped = await notes("read")({ path: join(f.allowed, "escape.md") });
  assert.equal(escaped.isError, true);
  assert.match(text(escaped), OUTSIDE_ALLOWED_FOLDERS);
  const home = tools(f, allow(f.home));
  const app = await home("read")({ path: join(f.app, "credentials.json") });
  assert.equal(app.isError, true);
  assert.match(text(app), PROTECTED_LOCATION);
});
