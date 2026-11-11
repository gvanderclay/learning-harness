import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  deniedCheck,
  describeFolders,
  FolderFile,
  type FolderSource,
  folderStatus,
  memoryFolders,
  parseFolders,
  type SourceReadDetails,
  sourceTools,
} from "../src/index.ts";

const ALLOWED_FOLDERS_SETTINGS = /allowed folders|Settings/u;
const ROADMAP = /Roadmap/u;
const OUTSIDE_THE_ALLOWED_FOLDERS = /outside the allowed folders/u;
const PROTECTED_LOCATION = /protected location/u;
const ALLOWED_FOLDERS = /Allowed folders:/u;
const ENV_CREDENTIALS_SSH = /\.env|credentials|\.ssh/u;
const NOT_A_TEXT_FILE = /not a text file/u;
const SHOWING_LINES_1_2000 =
  /Showing lines 1-2000 of 2500 \(2000 line limit\)\. Use offset=2001/u;
const LINE_2001 = /^line 2001/u;
const SKIPPED_1_UNAVAILABLE_ALLOWED = /Skipped 1 unavailable allowed folder/u;
const SKIPPED_1_PROTECTED_ALLOWED = /Skipped 1 protected allowed folder/u;
const CANNOT_BE_READ_RELIABLY = /cannot be read reliably/u;
const SNAPSHOT_HASH = /^[0-9a-f]{64}$/u;

interface Fixture {
  readonly app: string;
  readonly home: string;
  readonly notes: string;
  readonly outside: string;
}

async function fixture(): Promise<Fixture> {
  const home = await realpath(await mkdtemp(join(tmpdir(), "sources-")));
  const notes = join(home, "notes");
  const outside = join(home, "outside");
  const app = join(home, "app-private");
  await mkdir(join(notes, "deep", "node_modules"), { recursive: true });
  await mkdir(outside);
  await mkdir(app);
  await mkdir(join(home, ".ssh"));
  await writeFile(join(notes, "README.md"), "# Roadmap\nCaching\nQueues\n");
  await writeFile(join(notes, "deep", "caching.md"), "Cache stampede\n");
  await writeFile(join(notes, "deep", "node_modules", "x.md"), "Cache noise\n");
  await writeFile(join(notes, ".env"), "SECRET=1\n");
  await writeFile(join(notes, "image.png"), Buffer.from([0x89, 0x50, 0, 1]));
  await writeFile(join(outside, "private.md"), "Not allowed\n");
  await writeFile(join(app, "credentials.json"), "{}");
  await writeFile(join(home, ".ssh", "id"), "key");
  await symlink(join(outside, "private.md"), join(notes, "escape.md"));
  await symlink(app, join(notes, "app-link"));
  return { app, home, notes, outside };
}

function tools(f: Fixture, folders: FolderSource) {
  const list = sourceTools({
    folders,
    protection: { home: f.home, protectedRoots: [f.app] },
  });
  return (name: string) => {
    const tool = list.find((t) => t.name === name);
    assert.ok(tool, name);
    return (params: Record<string, unknown>) =>
      tool.execute("call", params as never);
  };
}

const allow = (...folders: string[]): FolderSource => ({
  read: () => Promise.resolve({ folders, ok: true }),
  write: () => Promise.reject(new Error("read-only fixture")),
});

function text(result: { content: readonly { type: string }[] }): string {
  const [first] = result.content;
  return first && "text" in first ? String(first.text) : "";
}

test("no allowed folders means no access, with the way forward", async () => {
  const f = await fixture();
  const call = tools(f, memoryFolders());
  const calls = [
    ["read", { path: join(f.notes, "README.md") }],
    ["ls", {}],
    ["find", { pattern: "*.md" }],
    ["grep", { pattern: "Cache" }],
  ] as const;
  const results = await Promise.all(
    calls.map(([name, params]) => call(name)(params))
  );
  for (const [index, result] of results.entries()) {
    assert.equal(result.isError, true, calls[index]?.[0]);
    assert.match(text(result), ALLOWED_FOLDERS_SETTINGS);
  }
});

test("read returns text inside an allowed folder and saves what was read", async () => {
  const f = await fixture();
  const result = await tools(f, allow(f.notes))("read")({
    path: join(f.notes, "README.md"),
  });
  assert.equal(result.isError, undefined);
  assert.equal(text(result), "# Roadmap\nCaching\nQueues\n");
  const details = result.details as SourceReadDetails;
  assert.equal(details.ok, true);
  assert.deepEqual(details.source, {
    target: join(f.notes, "README.md"),
    text: "# Roadmap\nCaching\nQueues\n",
    tool: "read",
  });
  assert.equal(details.provenance?.body.start, 0);
  assert.equal(details.provenance?.body.end, details.source.text.length);
  assert.equal(details.provenance?.lineStart, 1);
  assert.equal(details.provenance?.totalLines, 4);
  assert.match(details.provenance?.snapshotHash ?? "", SNAPSHOT_HASH);
});

test("home-relative and ~ paths resolve against home, then containment applies", async () => {
  const f = await fixture();
  const read = tools(f, allow(f.notes))("read");
  assert.match(text(await read({ path: "~/notes/README.md" })), ROADMAP);
  assert.match(text(await read({ path: "notes/README.md" })), ROADMAP);
  const outside = await read({ path: "outside/private.md" });
  assert.equal(outside.isError, true);
  assert.match(text(outside), OUTSIDE_THE_ALLOWED_FOLDERS);
});

test("symlinks cannot escape an allowed folder or reach a protected root", async () => {
  const f = await fixture();
  const read = tools(f, allow(f.notes))("read");
  const escaped = await read({ path: join(f.notes, "escape.md") });
  assert.equal(escaped.isError, true);
  assert.match(text(escaped), OUTSIDE_THE_ALLOWED_FOLDERS);
  const app = await read({
    path: join(f.notes, "app-link", "credentials.json"),
  });
  assert.equal(app.isError, true);
  assert.match(text(app), PROTECTED_LOCATION);
});

test("protected locations stay closed even when their folder is allowed", async () => {
  const f = await fixture();
  const read = tools(f, allow(f.home))("read");
  const paths = [
    join(f.notes, ".env"),
    join(f.home, ".ssh", "id"),
    join(f.home, ".SSH", "id"),
    join(f.app, "credentials.json"),
  ];
  const results = await Promise.all(paths.map((path) => read({ path })));
  for (const [index, result] of results.entries()) {
    assert.equal(result.isError, true, paths[index]);
    assert.match(text(result), PROTECTED_LOCATION, paths[index]);
  }
  const listing = text(await tools(f, allow(f.home))("ls")({}));
  assert.match(listing, ALLOWED_FOLDERS);
  const found = text(await tools(f, allow(f.home))("find")({ pattern: "*" }));
  assert.doesNotMatch(found, ENV_CREDENTIALS_SSH);
});

test("read refuses binary files and continues long files by offset", async () => {
  const f = await fixture();
  const read = tools(f, allow(f.notes))("read");
  const image = await read({ path: join(f.notes, "image.png") });
  assert.equal(image.isError, true);
  assert.match(text(image), NOT_A_TEXT_FILE);
  const long = Array.from({ length: 2500 }, (_, i) => `line ${i + 1}`).join(
    "\n"
  );
  await writeFile(join(f.notes, "long.md"), long);
  const first = text(await read({ path: join(f.notes, "long.md") }));
  assert.match(first, SHOWING_LINES_1_2000);
  const rest = text(
    await read({ offset: 2001, path: join(f.notes, "long.md") })
  );
  assert.match(rest, LINE_2001);
  const beyond = await read({ offset: 9999, path: join(f.notes, "long.md") });
  assert.equal(beyond.isError, true);
});

test("ls lists allowed folders by default and hides denied entries", async () => {
  const f = await fixture();
  const ls = tools(f, allow(f.notes, f.outside))("ls");
  assert.equal(
    text(await ls({})),
    `Allowed folders:\n${f.notes}\n${f.outside}`
  );
  const entries = text(await ls({ path: f.notes }));
  // escape.md links into outside, which is allowed here; app-link and .env stay hidden.
  assert.deepEqual(entries.split("\n"), [
    "deep/",
    "escape.md",
    "image.png",
    "README.md",
  ]);
  const notesOnly = text(
    await tools(f, allow(f.notes))("ls")({ path: f.notes })
  );
  assert.deepEqual(notesOnly.split("\n"), ["deep/", "image.png", "README.md"]);
});

test("find and grep search every allowed folder, skipping noise and denials", async () => {
  const f = await fixture();
  const call = tools(f, allow(f.notes, f.outside));
  const found = text(await call("find")({ pattern: "*.md" }));
  assert.deepEqual(
    found.split("\n").sort(),
    [
      join(f.notes, "README.md"),
      join(f.notes, "deep", "caching.md"),
      join(f.outside, "private.md"),
    ].sort()
  );
  const relative = text(
    await call("find")({ path: f.notes, pattern: "deep/*.md" })
  );
  assert.equal(relative, "deep/caching.md");
  const grep = text(await call("grep")({ ignoreCase: true, pattern: "cache" }));
  assert.equal(
    grep,
    `${join(f.notes, "deep", "caching.md")}:1: Cache stampede`
  );
  const context = text(
    await call("grep")({
      context: 1,
      path: join(f.notes, "README.md"),
      pattern: "Caching",
    })
  );
  assert.equal(
    context,
    "README.md-1- # Roadmap\nREADME.md:2: Caching\nREADME.md-3- Queues"
  );
  const bad = await call("grep")({ pattern: "(" });
  assert.equal(bad.isError, true);
});

test("unavailable and protected allowed folders are reported, never widened", async () => {
  const f = await fixture();
  const missing = join(f.home, "gone");
  const call = tools(f, allow(f.notes, missing, join(f.home, ".ssh")));
  const listing = text(await call("ls")({}));
  assert.match(listing, SKIPPED_1_UNAVAILABLE_ALLOWED);
  assert.match(listing, SKIPPED_1_PROTECTED_ALLOWED);
  const denied = deniedCheck({ home: f.home, protectedRoots: [f.app] });
  assert.equal(folderStatus(f.notes, denied), "available");
  assert.equal(folderStatus(missing, denied), "unavailable");
  assert.equal(folderStatus(join(f.home, ".ssh"), denied), "protected");
  assert.equal(folderStatus(f.app, denied), "protected");
});

test("the folder file is strict, atomic and fails closed", async () => {
  const f = await fixture();
  const file = new FolderFile(join(f.app, "settings", "folders.json"));
  assert.deepEqual(await file.read(), { folders: [], ok: true });
  assert.deepEqual(
    await file.write({ folders: [f.notes, f.notes, `${f.outside}/`] }),
    {
      folders: [f.notes, f.outside],
      ok: true,
    }
  );
  assert.deepEqual(await file.read(), {
    folders: [f.notes, f.outside],
    ok: true,
  });
  assert.equal((await file.write({ folders: ["relative"] })).ok, false);
  assert.equal((await file.write({ extra: 1, folders: [] })).ok, false);
  assert.deepEqual(await file.read(), {
    folders: [f.notes, f.outside],
    ok: true,
  });
  await writeFile(file.path, "{not json");
  const corrupt = await file.read();
  assert.equal(corrupt.ok, false);
  const result = await tools(f, file)("ls")({});
  assert.equal(result.isError, true);
  assert.match(text(result), CANNOT_BE_READ_RELIABLY);
  assert.equal(parseFolders({ folders: ["/a\0b"] }).ok, false);
});

test("an extra denial keeps course session records closed inside an allowed folder", async () => {
  const f = await fixture();
  await mkdir(join(f.notes, "sessions"));
  await writeFile(join(f.notes, "sessions", "s.json"), "{}");
  const [read] = sourceTools({
    folders: allow(f.notes),
    protection: {
      denied: (path) => path.startsWith(join(f.notes, "sessions")),
      home: f.home,
      protectedRoots: [],
    },
  });
  assert.ok(read);
  const result = await read.execute("call", {
    path: join(f.notes, "sessions", "s.json"),
  } as never);
  assert.equal(result.isError, true);
  assert.match(text(result), PROTECTED_LOCATION);
});

test("the in-memory list starts empty and reports folder states", async () => {
  const f = await fixture();
  const folders = memoryFolders();
  assert.deepEqual(await folders.read(), { folders: [], ok: true });
  await folders.write({ folders: [f.notes, join(f.home, "gone"), f.app] });
  assert.deepEqual(
    describeFolders(await folders.read(), {
      home: f.home,
      protectedRoots: [f.app],
    }),
    {
      folders: [
        { path: f.notes, status: "available" },
        { path: join(f.home, "gone"), status: "unavailable" },
        { path: f.app, status: "protected" },
      ],
    }
  );
  assert.deepEqual(
    describeFolders(
      { error: "broken", ok: false },
      { home: f.home, protectedRoots: [] }
    ),
    { folders: [], problem: "broken" }
  );
});
