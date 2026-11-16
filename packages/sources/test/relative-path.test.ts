import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import {
  memoryFolders,
  PdfLibrary,
  type SourceReadDetails,
  sourceTools,
} from "../src/index.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

async function fixture(t: TestContext) {
  const directory = await realpath(
    await mkdtemp(resolve(".scratch/tmp/relative-source-"))
  );
  t.after(() => rm(directory, { force: true, recursive: true }));
  const home = join(directory, "home");
  const root = join(directory, "sources", "followup-study");
  const outside = join(directory, "outside");
  const privateRoot = join(directory, "private");
  await Promise.all(
    [home, root, outside, privateRoot].map((path) =>
      mkdir(path, { recursive: true })
    )
  );
  await writeFile(join(root, "intro.md"), "Shared work\n");
  await writeFile(join(outside, "secret.md"), "Outside\n");
  const folders = memoryFolders();
  await folders.write({ folders: [root] });
  const access = {
    folders,
    protection: { home, protectedRoots: [privateRoot] },
  };
  const list = sourceTools(access);
  const call = (name: string, params: Record<string, unknown>) => {
    const tool = list.find((item) => item.name === name);
    assert.ok(tool);
    return tool.execute("test", params as never);
  };
  return { access, call, directory, folders, home, outside, privateRoot, root };
}

function body(result: { content: readonly { type: string }[] }) {
  const [first] = result.content;
  return first && "text" in first ? String(first.text) : "";
}

const legacyRefusal = (path: string) =>
  `Access denied: ${path} is outside the allowed folders, or no allowed folders are available. Use ls without a path to list allowed folders, or ask the learner to add the folder in Settings.`;

test("relative reads use an allowed root or its own name and save canonical provenance", async (t) => {
  const f = await fixture(t);
  const absolute = await f.call("read", { path: join(f.root, "intro.md") });
  await Promise.all(
    [
      "intro.md",
      "followup-study/intro.md",
      "followup-study/intro.md/",
      "./followup-study/intro.md",
    ].map(async (path) => {
      const result = await f.call("read", { path });
      assert.equal(result.isError, undefined, body(result));
      assert.equal(body(result), body(absolute));
      const details = result.details as SourceReadDetails;
      assert.deepEqual(
        details.provenance,
        (absolute.details as SourceReadDetails).provenance
      );
      assert.equal(details.provenance?.canonicalPath, join(f.root, "intro.md"));
      assert.equal(
        details.source.target,
        path,
        "the requested target stays verbatim"
      );
    })
  );
});

test("working home-relative, absolute and tilde paths retain priority and byte-identical results", async (t) => {
  const f = await fixture(t);
  await mkdir(join(f.home, "notes"));
  await writeFile(join(f.home, "notes", "intro.md"), "Home wins\n");
  await mkdir(join(f.root, "notes"));
  await writeFile(join(f.root, "notes", "intro.md"), "Root alternative\n");
  await f.folders.write({ folders: [join(f.home, "notes"), f.root] });
  const absolute = await f.call("read", {
    path: join(f.home, "notes", "intro.md"),
  });
  await Promise.all(
    ["notes/intro.md", "~/notes/intro.md"].map(async (path) => {
      const result = await f.call("read", { path });
      assert.equal(result.isError, undefined);
      assert.equal(body(result), "Home wins\n");
      assert.deepEqual(
        (result.details as SourceReadDetails).provenance,
        (absolute.details as SourceReadDetails).provenance
      );
    })
  );
  const missing = await f.call("read", { path: "notes/missing.md" });
  assert.equal(missing.isError, true);
  assert.ok(
    body(missing).startsWith("Cannot read:"),
    "permitted missing home paths do not fall back"
  );
  const denied = join(f.outside, "secret.md");
  assert.equal(
    body(await f.call("read", { path: denied })),
    legacyRefusal(denied)
  );
});

test("relative ambiguity refuses and lists canonical matches, including same-basename roots", async (t) => {
  const f = await fixture(t);
  const second = join(f.directory, "other", basename(f.root));
  await mkdir(second, { recursive: true });
  await writeFile(join(second, "intro.md"), "Other\n");
  await f.folders.write({ folders: [f.root, second] });
  const matches = [join(f.root, "intro.md"), join(second, "intro.md")];
  assert.equal(
    body(await f.call("read", { path: "intro.md" })),
    `Access denied: relative path "intro.md" is ambiguous. Matching absolute paths: ${JSON.stringify(matches)}. Use one of these absolute paths.`
  );
  await Promise.all(
    ["intro.md", "followup-study/intro.md"].map(async (path) => {
      const result = await f.call("read", { path });
      assert.equal(result.isError, true);
      assert.ok(body(result).includes("ambiguous"), body(result));
      assert.ok(body(result).includes(join(f.root, "intro.md")));
      assert.ok(body(result).includes(join(second, "intro.md")));
    })
  );
});

test("symlink roots and duplicate canonical candidates resolve only once", async (t) => {
  const f = await fixture(t);
  const alias = join(f.directory, "alias");
  await symlink(f.root, alias);
  await f.folders.write({ folders: [alias, f.root] });
  await mkdir(join(f.root, "followup-study"));
  await symlink(
    join(f.root, "intro.md"),
    join(f.root, "followup-study", "intro.md")
  );
  const result = await f.call("read", { path: "followup-study/intro.md" });
  assert.equal(result.isError, undefined, body(result));
  assert.equal(
    (result.details as SourceReadDetails).provenance?.canonicalPath,
    join(f.root, "intro.md")
  );
});

test("traversal, escaping symlinks and protected names cannot gain access through fallback", async (t) => {
  const f = await fixture(t);
  await symlink(f.outside, join(f.root, "escape"));
  await symlink(f.privateRoot, join(f.root, "private-link"));
  await writeFile(join(f.privateRoot, "hidden.md"), "Private\n");
  await writeFile(join(f.root, ".env"), "Never read\n");
  await mkdir(join(f.root, ".ssh"));
  await writeFile(
    join(f.root, ".ssh", "intro.md"),
    "Do not reinterpret a protected home name\n"
  );
  await Promise.all(
    [
      "../outside/secret.md",
      "../followup-study/intro.md",
      "escape/secret.md",
      "private-link/hidden.md",
      ".env",
      ".ssh/intro.md",
    ].map(async (path) => {
      const result = await f.call("read", { path });
      assert.equal(result.isError, true, path);
      assert.ok(!body(result).includes("Never read"), path);
      assert.ok(!body(result).includes("Do not reinterpret"), path);
    })
  );
});

test("unmatched relative paths name roots without revealing outside existence; no folders stays unchanged", async (t) => {
  const f = await fixture(t);
  await Promise.all(
    ["missing.md", "outside/secret.md"].map(async (path) => {
      const result = await f.call("read", { path });
      assert.equal(result.isError, true);
      assert.ok(body(result).startsWith(legacyRefusal(path)));
      assert.ok(body(result).includes(f.root));
      assert.ok(
        body(result).includes(
          "Relative paths are resolved against these folders; use an absolute path from ls or find."
        )
      );
      assert.ok(!body(result).includes("exists"));
    })
  );
  await f.folders.write({ folders: [] });
  assert.equal(
    body(await f.call("read", { path: "intro.md" })),
    legacyRefusal("intro.md")
  );
});

test("ls, find, grep and PDF operations share relative path resolution", async (t) => {
  const f = await fixture(t);
  const ls = await f.call("ls", { path: "followup-study" });
  assert.equal(ls.isError, undefined, body(ls));
  assert.equal(body(ls), "intro.md");
  const found = await f.call("find", {
    path: "followup-study",
    pattern: "**/*.md",
  });
  assert.equal(found.isError, undefined, body(found));
  assert.equal(body(found), "intro.md");
  const grep = await f.call("grep", { path: "intro.md", pattern: "Shared" });
  assert.equal(grep.isError, undefined, body(grep));
  assert.equal(body(grep), "intro.md:1: Shared work");
  await writeFile(
    join(f.root, "book.pdf"),
    tinyPdf([{ runs: [{ text: "Shared work", x: 72, y: 700 }] }])
  );
  const library = new PdfLibrary({
    protection: f.access.protection,
    storeDirectory: f.privateRoot,
  });
  assert.equal(
    await library.resolvePath("book.pdf", f.access),
    join(f.root, "book.pdf")
  );
  const relative = await library.info("followup-study/book.pdf", f.access);
  assert.deepEqual(
    relative,
    await library.info(join(f.root, "book.pdf"), f.access)
  );
  assert.equal(relative.path, join(f.root, "book.pdf"));
});

test("a protected location inside an allowed root is refused through a relative path", async (t) => {
  const f = await fixture(t);
  const sessions = join(f.root, "sessions");
  await mkdir(sessions);
  await writeFile(join(sessions, "x.md"), "Session record\n");
  const tools = sourceTools({
    folders: f.folders,
    protection: { home: f.home, protectedRoots: [f.privateRoot, sessions] },
  });
  const read = tools.find((tool) => tool.name === "read");
  assert.ok(read);
  const absolute = await read.execute("test", {
    path: join(sessions, "x.md"),
  } as never);
  assert.equal(absolute.isError, true);
  assert.ok(body(absolute).includes("is a protected location"), body(absolute));
  const relative = await read.execute("test", {
    path: "sessions/x.md",
  } as never);
  assert.equal(relative.isError, true);
  const text = body(relative);
  assert.ok(!text.includes("Session record"), text);
  // A denied candidate is dropped silently, so the refusal keeps the unmatched-relative
  // wording: decision §62 forbids disclosing a protected candidate's existence.
  assert.ok(text.startsWith(legacyRefusal("sessions/x.md")), text);
  assert.ok(text.includes(f.root), text);
});

test("an existing outside file and a missing outside path get the same refusal", async (t) => {
  const f = await fixture(t);
  await writeFile(join(f.home, "notes.md"), "Home note\n");
  const existing = await f.call("read", { path: "notes.md" });
  const missing = await f.call("read", { path: "absent.md" });
  assert.equal(existing.isError, true);
  assert.equal(missing.isError, true);
  assert.ok(!body(existing).includes("Home note"));
  const appendedText = (
    result: { content: readonly { type: string }[] },
    path: string
  ) => {
    const refusal = legacyRefusal(path);
    assert.ok(body(result).startsWith(refusal), body(result));
    return body(result).slice(refusal.length);
  };
  // Identical apart from the requested path, which the caller already supplied.
  assert.equal(
    appendedText(existing, "notes.md"),
    appendedText(missing, "absent.md")
  );
  // The same path refuses identically before and after the file exists.
  await rm(join(f.home, "notes.md"));
  assert.equal(
    body(await f.call("read", { path: "notes.md" })),
    body(existing)
  );
});

test("a first segment differing only in case does not resolve from the root's parent", async (t) => {
  const f = await fixture(t);
  const variant = `${basename(f.root).toUpperCase()}/intro.md`;
  const result = await f.call("read", { path: variant });
  assert.equal(result.isError, true);
  assert.ok(body(result).startsWith(legacyRefusal(variant)), body(result));
});

test("a deleted allowed folder refuses with the unchanged message", async (t) => {
  const f = await fixture(t);
  await rm(f.root, { force: true, recursive: true });
  const result = await f.call("read", { path: "intro.md" });
  assert.equal(result.isError, true);
  assert.equal(body(result), legacyRefusal("intro.md"));
});

test("a dot path lists the allowed root instead of the home directory", async (t) => {
  const f = await fixture(t);
  const result = await f.call("ls", { path: "." });
  assert.equal(result.isError, undefined, body(result));
  assert.equal(body(result), "intro.md");
});
