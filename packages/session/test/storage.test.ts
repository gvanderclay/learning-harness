import assert from "node:assert/strict";
import fs from "node:fs";
import fsp, {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { type TestContext, test } from "node:test";
import {
  deniedCheck,
  memoryFolders,
  PdfLibrary,
  sourceTools,
} from "@learning-harness/sources";
import { sessionStorage } from "../src/storage.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";

const protectedLocation = /protected location/u;
const pdfError = {
  message:
    "PDF private directories must be outside the course and credential/agent locations.",
};
const captureError = {
  message: "Debug capture directory must be outside the course directory.",
};

async function fixture(t: TestContext) {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  const root = await realpath(
    await mkdtemp(resolve(".scratch/tmp/session-storage-"))
  );
  t.after(() => rm(root, { force: true, recursive: true }));
  const labs = join(root, "course");
  const home = join(root, "home");
  await Promise.all([mkdir(labs), mkdir(home), mkdir(join(root, "learning"))]);
  const pdf = {
    modelDirectory: join(root, "models"),
  };
  return { home, labs, pdf, root };
}

test("storage setup resolves defaults with absent/empty capture and independent initially empty folder lists", async (t) => {
  const { home, labs } = await fixture(t);
  const support = join(
    home,
    "Library/Application Support/dev.learningharness.app"
  );
  const absent = await sessionStorage(
    labs,
    { learningDirectory: join(labs, "../learning") },
    home
  );
  const empty = await sessionStorage(
    labs,
    { debugCaptureDirectory: "", learningDirectory: join(labs, "../learning") },
    home
  );
  for (const setup of [absent, empty]) {
    assert.equal(setup.captureDirectory, undefined);
    assert.equal(
      setup.storeDirectory,
      join(labs, "../learning/archive/pdf-text")
    );
    assert.equal(setup.modelDirectory, join(support, "pdf-models"));
    assert.equal(setup.sources.protection.home, home);
    assert.deepEqual(setup.sources.protection.protectedRoots, [
      join(labs, "../learning"),
      join(support, "debug"),
      join(labs, "../learning/archive/pdf-text"),
      join(support, "pdf-models"),
    ]);
  }
  assert.deepEqual(await absent.sources.folders.read(), {
    folders: [],
    ok: true,
  });
  assert.deepEqual(await empty.sources.folders.read(), {
    folders: [],
    ok: true,
  });
  await absent.sources.folders.write({ folders: [labs] });
  assert.deepEqual(await empty.sources.folders.read(), {
    folders: [],
    ok: true,
  });
  assert.deepEqual(await readdir(home), []);
});

test("storage setup retains relative PDF spelling, canonicalizes capture, orders protection and passes folders through unread", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const target = join(root, "private");
  await mkdir(target);
  const alias = join(root, "private-alias");
  await symlink(target, alias);
  const folders = memoryFolders();
  const read = t.mock.method(folders, "read");
  const protectedRoots = [
    "relative-protection",
    join(root, "caller-private"),
    "relative-protection",
  ];
  const setup = await sessionStorage(
    labs,
    {
      debugCaptureDirectory: relative(
        process.cwd(),
        join(alias, "missing/debug")
      ),
      learningDirectory: join(labs, "../learning"),
      pdf: {
        modelDirectory: relative(process.cwd(), pdf.modelDirectory),
      },
      sources: { folders, protectedRoots },
    },
    home
  );
  assert.equal(setup.captureDirectory, join(target, "missing/debug"));
  assert.equal(
    setup.storeDirectory,
    join(labs, "../learning/archive/pdf-text")
  );
  assert.equal(setup.modelDirectory, pdf.modelDirectory);
  assert.equal(setup.sources.folders, folders);
  assert.equal(read.mock.callCount(), 0);
  assert.deepEqual(setup.sources.protection.protectedRoots, [
    ...protectedRoots,
    join(labs, "../learning"),
    join(home, "Library/Application Support/dev.learningharness.app/debug"),
    join(target, "missing/debug"),
    join(labs, "../learning/archive/pdf-text"),
    pdf.modelDirectory,
  ]);
  assert.deepEqual(protectedRoots, [
    "relative-protection",
    join(root, "caller-private"),
    "relative-protection",
  ]);
  await folders.write({ folders: [root] });
  assert.deepEqual(await setup.sources.folders.read(), {
    folders: [root],
    ok: true,
  });
  await assert.rejects(stat(join(target, "missing")), { code: "ENOENT" });
});

test("PDF admission refuses equality, descendants and ancestors through named/canonical paths, not segment-prefix siblings", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const alias = join(root, "course-alias");
  await symlink(labs, alias);
  const parentAlias = join(root, "parent-alias");
  await symlink(root, parentAlias);
  const refused = [
    labs,
    join(labs, "missing/cache"),
    root,
    alias,
    join(alias, "missing/cache"),
    parentAlias,
  ];
  await Promise.all(
    ["modelDirectory"].flatMap((field) =>
      refused.map((directory) =>
        t.test(
          `${field} refuses ${relative(root, directory) || "."}`,
          async () => {
            await assert.rejects(
              sessionStorage(
                labs,
                {
                  learningDirectory: join(labs, "../learning"),
                  pdf: { ...pdf, [field]: directory },
                },
                home
              ),
              pdfError
            );
          }
        )
      )
    )
  );
  const admitted = await sessionStorage(
    labs,
    {
      learningDirectory: join(labs, "../learning"),
      pdf: {
        modelDirectory: `${alias}-sibling/models`,
      },
    },
    home
  );
  assert.equal(
    admitted.storeDirectory,
    join(labs, "../learning/archive/pdf-text")
  );
  assert.equal(admitted.modelDirectory, `${alias}-sibling/models`);
});

test("explicit empty PDF roots resolve to cwd rather than falling back to defaults", async (t) => {
  const { home, labs, pdf } = await fixture(t);
  // Cwd contains this synthetic course: either empty override must be refused as an ancestor.
  await Promise.all(
    ["modelDirectory"].map((field) =>
      assert.rejects(
        sessionStorage(
          labs,
          {
            learningDirectory: join(labs, "../learning"),
            pdf: { ...pdf, [field]: "" },
          },
          home
        ),
        pdfError
      )
    )
  );
});

test("PDF admission refuses named/canonical sensitive and agent aliases, including missing descendants", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const roots = await Promise.all(
    [".SSH", ".config/gcloud", "Library/KEYCHAINS", ".pi/agent", ".agents"].map(
      async (sensitive, index) => {
        const target = join(root, `sensitive-${index}`);
        const named = join(home, sensitive);
        await mkdir(join(target, "existing"), { recursive: true });
        await mkdir(dirname(named), { recursive: true });
        await symlink(target, named);
        return { named, sensitive, target };
      }
    )
  );
  await Promise.all(
    roots.flatMap(({ named, sensitive, target }) =>
      [
        named,
        join(named, "existing"),
        join(named, "missing/child"),
        target,
        join(target, "existing"),
        join(target, "missing/child"),
      ].flatMap((directory) =>
        ["modelDirectory"].map((field) =>
          t.test(
            `${sensitive}/${field}/${relative(root, directory)}`,
            async () => {
              await assert.rejects(
                sessionStorage(
                  labs,
                  {
                    learningDirectory: join(labs, "../learning"),
                    pdf: { ...pdf, [field]: directory },
                  },
                  home
                ),
                pdfError
              );
            }
          )
        )
      )
    )
  );
  await Promise.all(
    roots.map(({ target }) =>
      sessionStorage(
        labs,
        {
          learningDirectory: join(labs, "../learning"),
          pdf: {
            modelDirectory: `${target}-sibling/models`,
          },
        },
        home
      )
    )
  );
});

test("capture admission follows existing symlink ancestors but keeps its current course-ancestor asymmetry", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const alias = join(root, "course-alias");
  await symlink(labs, alias);
  await Promise.all(
    [
      labs,
      join(labs, "missing/debug"),
      alias,
      join(alias, "missing/debug"),
    ].map((directory) =>
      assert.rejects(
        sessionStorage(
          labs,
          {
            debugCaptureDirectory: directory,
            learningDirectory: join(labs, "../learning"),
            pdf,
          },
          home
        ),
        captureError
      )
    )
  );
  const parentAlias = join(root, "parent-alias");
  await symlink(root, parentAlias);
  const parent = await sessionStorage(
    labs,
    {
      debugCaptureDirectory: parentAlias,
      learningDirectory: join(labs, "../learning"),
      pdf,
    },
    home
  );
  assert.equal(parent.captureDirectory, root);
  const sibling = await sessionStorage(
    labs,
    {
      debugCaptureDirectory: `${labs}-sibling/debug`,
      learningDirectory: join(labs, "../learning"),
      pdf,
    },
    home
  );
  assert.equal(sibling.captureDirectory, `${labs}-sibling/debug`);
});

test("capture physicalPath keeps lexical fallback on ENOTDIR and symlink-loop errors", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  await writeFile(join(root, "file"), "synthetic");
  await symlink("loop", join(root, "loop"));
  await Promise.all(
    [join(root, "file/debug"), join(root, "loop/debug")].map(
      async (directory) => {
        const setup = await sessionStorage(
          labs,
          {
            debugCaptureDirectory: directory,
            learningDirectory: join(labs, "../learning"),
            pdf,
          },
          home
        );
        assert.equal(setup.captureDirectory, directory);
      }
    )
  );
});

test("setup composes course-record denials and leaves allowed folders and sensitive aliases dynamic per call", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const setup = await sessionStorage(
    labs,
    { learningDirectory: join(labs, "../learning"), pdf },
    home
  );
  const denied = deniedCheck(setup.sources.protection);
  assert.equal(
    denied(join(labs, ".learning-harness/sessions/record.json")),
    true
  );
  assert.equal(denied(join(labs, "orphaned-lab/sessions/legacy.json")), true);
  assert.equal(denied(join(labs, "lab/sessions-sibling/note.md")), false);
  assert.equal(denied(join(labs, "notes.md")), false);
  const path = join(root, "notes.md");
  await writeFile(path, "synthetic public note");
  const read = sourceTools(setup.sources).find((tool) => tool.name === "read");
  assert.ok(read);
  assert.equal((await read.execute("empty", { path })).isError, true);
  await setup.sources.folders.write({ folders: [root] });
  assert.notEqual((await read.execute("allowed", { path })).isError, true);
  // A sensitive alias added after setup is seen by the next source call, not frozen at admission.
  await symlink(root, join(home, ".ssh"));
  const protectedRead = await read.execute("now-private", { path });
  assert.equal(protectedRead.isError, true);
  assert.match(JSON.stringify(protectedRead.content), protectedLocation);
  await setup.sources.folders.write({ folders: [] });
  assert.deepEqual(await setup.sources.folders.read(), {
    folders: [],
    ok: true,
  });
});

test("the admitted learning folder is refused by the learner text tools and the PDF library and still reads siblings", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const allowed = join(root, "allowed");
  const learning = join(allowed, "learning");
  await mkdir(join(learning, "lessons"), { recursive: true });
  await mkdir(join(allowed, "notes"));
  await writeFile(join(learning, "lessons/keys.md"), "PRIVATE ANSWER KEY\n");
  await writeFile(
    join(learning, "keys.pdf"),
    tinyPdf([{ runs: [{ text: "PRIVATE KEY", x: 72, y: 700 }] }])
  );
  await writeFile(join(allowed, "notes/sibling.md"), "Shared work\n");
  await writeFile(
    join(allowed, "notes/sibling.pdf"),
    tinyPdf([{ runs: [{ text: "Sibling PDF", x: 72, y: 700 }] }])
  );
  const setup = await sessionStorage(
    labs,
    { learningDirectory: learning, pdf },
    home
  );
  assert.ok(setup.sources.protection.protectedRoots.includes(learning));
  await setup.sources.folders.write({ folders: [allowed] });
  const body = (result: { content: readonly { type: string }[] }) => {
    const [first] = result.content;
    return first && "text" in first ? String(first.text) : "";
  };
  const tools = sourceTools(setup.sources);
  const call = async (name: string, params: Record<string, unknown>) => {
    const tool = tools.find((candidate) => candidate.name === name);
    assert.ok(tool, name);
    return await tool.execute("learning", params as never);
  };
  const refused = [
    ["read", { path: join(learning, "lessons/keys.md") }],
    ["ls", { path: join(learning, "lessons") }],
    ["find", { path: learning, pattern: "**/*.md" }],
    ["grep", { path: learning, pattern: "PRIVATE" }],
  ] as const;
  const results = await Promise.all(
    refused.map(async ([name, params]) => ({
      name,
      result: await call(name, params),
    }))
  );
  for (const { name, result } of results) {
    assert.equal(result.isError, true, name);
    assert.match(body(result), protectedLocation);
  }
  // A relative spelling inside the allowed folder is refused without disclosing the key.
  const relativeRead = await call("read", {
    path: "learning/lessons/keys.md",
  });
  assert.equal(relativeRead.isError, true);
  assert.ok(!body(relativeRead).includes("PRIVATE ANSWER KEY"));
  assert.equal(
    body(await call("read", { path: join(allowed, "notes/sibling.md") })),
    "Shared work\n"
  );
  assert.equal(
    body(await call("ls", { path: join(allowed, "notes") })),
    "sibling.md\nsibling.pdf"
  );
  assert.equal(
    body(
      await call("find", {
        path: join(allowed, "notes"),
        pattern: "**/*.md",
      })
    ),
    "sibling.md"
  );
  assert.equal(
    body(
      await call("grep", { path: join(allowed, "notes"), pattern: "Shared" })
    ),
    "sibling.md:1: Shared work"
  );
  // The pdf AgentTool's own refusal, before any nested reader request, is covered in
  // pdf.test.ts ("the pdf tool refuses a learning-folder PDF...").
  const library = new PdfLibrary({
    protection: setup.sources.protection,
    storeDirectory: setup.storeDirectory,
  });
  await assert.rejects(
    library.info(join(learning, "keys.pdf"), setup.sources),
    protectedLocation
  );
  const sibling = await library.info(
    join(allowed, "notes/sibling.pdf"),
    setup.sources
  );
  assert.equal(sibling.path, join(allowed, "notes/sibling.pdf"));
});

test("setup is lazy without prompts, runtime or store: no file reads, writes or lease opens", async (t) => {
  const { home, labs, pdf, root } = await fixture(t);
  const forbidden = () => {
    throw new Error(
      "setup must not read files, write directories or open a store"
    );
  };
  t.mock.method(fs, "openSync", forbidden);
  t.mock.method(fsp, "open", forbidden);
  t.mock.method(fsp, "readFile", forbidden);
  t.mock.method(fsp, "mkdir", forbidden);
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  const setup = await sessionStorage(
    labs,
    {
      debugCaptureDirectory: join(root, "debug"),
      learningDirectory: join(labs, "../learning"),
      pdf,
    },
    home
  );
  await sessionStorage(
    labs,
    { learningDirectory: join(labs, "../learning"), pdf },
    home
  );
  assert.deepEqual(await readdir(labs), []);
  assert.deepEqual(await readdir(home), []);
  await Promise.all(
    [setup.captureDirectory, setup.storeDirectory, setup.modelDirectory].map(
      (path) => {
        assert.ok(path);
        return assert.rejects(stat(path), { code: "ENOENT" });
      }
    )
  );
});
