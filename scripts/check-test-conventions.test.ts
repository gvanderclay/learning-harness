import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import {
  type ConventionException,
  checkTestConventions,
} from "./check-test-conventions.ts";

const sessionFile = "packages/session/test/example.test.ts";
const offlineDiagnostic = /example\.test\.ts:\d+: offline-session-start:/u;
const bypass = `const { Sessions: SessionsClass } = await import("../src/index.ts");
await SessionsClass.start({});`;

async function fixture(
  t: { after: (fn: () => Promise<void>) => void },
  files: Readonly<Record<string, string>>
) {
  const temporary = resolve(".scratch/tmp");
  await mkdir(temporary, { recursive: true });
  const root = await mkdtemp(resolve(temporary, "test-conventions-"));
  t.after(() => rm(root, { recursive: true }));
  await Promise.all(
    Object.entries(files).map(async ([path, content]) => {
      const file = resolve(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
    })
  );
  return root;
}

async function problems(
  t: Parameters<typeof fixture>[0],
  files: Readonly<Record<string, string>>,
  exceptions: readonly ConventionException[] = []
) {
  return checkTestConventions(await fixture(t, files), exceptions);
}

for (const source of [
  bypass,
  'import { Sessions as Raw } from "../src/index.ts";\nRaw.start({});',
  'import * as raw from "../src/index.ts";\nraw.Sessions.start({});',
  'const raw = await import("../src/index.ts");\nraw.Sessions["start"]({});',
  'import { Sessions } from "../src/index.ts";\nconst Raw = Sessions; Raw.start({});',
  '(await import("../src/index.ts")).Sessions.start({});',
  'import { Sessions } from "@learning-harness/session";\nSessions.start({});',
]) {
  test(`offline-session-start rejects ${source}`, async (t) => {
    const found = await problems(t, { [sessionFile]: source });
    assert.equal(found.length, 1);
    assert.match(found[0] ?? "", offlineDiagnostic);
    assert.ok(found[0]?.includes("startSessions() from test/support.ts"));
  });
}

test("allows the shared wrapper, export inspection, type references, and unrelated or shadowed starts", async (t) => {
  assert.deepEqual(
    await problems(t, {
      "packages/session/test/support.ts": bypass,
      [sessionFile]: `import { Sessions } from "../src/index.ts";
const exported = await import("../src/index.ts");
Object.keys(exported);
type Input = Parameters<typeof Sessions.start>[0];
function unrelated(Sessions: { start: () => void }) { Sessions.start(); }
// Sessions.start({});
const text = "Sessions.start({})";
import { startSessions } from "./support.ts";
startSessions({});`,
      "packages/other/test/example.test.ts": `// Other packages have their own setup.\n${bypass}`,
    }),
    []
  );
});

test("offline exceptions apply to one named site, not every start in a file", async (t) => {
  const source = `async function legacy() { ${bypass} }
async function added() { ${bypass} }`;
  const exceptions: readonly ConventionException[] = [
    {
      file: sessionFile,
      reason: "Existing fixture awaits test-code-quality.md P2.",
      rule: "offline-session-start",
      scope: "legacy",
    },
  ];
  const found = await problems(t, { [sessionFile]: source }, exceptions);
  assert.equal(found.length, 1);
  assert.ok(found[0]?.includes("offline-session-start"));
  assert.deepEqual(
    await problems(
      t,
      { [sessionFile]: `async function legacy() { ${bypass} }` },
      exceptions
    ),
    []
  );
});

test("a grandfathered helper permits one start, not a second call", async (t) => {
  const found = await problems(
    t,
    {
      [sessionFile]: `async function legacy() { ${bypass} await SessionsClass.start({}); }`,
    },
    [
      {
        file: sessionFile,
        reason: "Existing setup awaits test-code-quality.md P2.",
        rule: "offline-session-start",
        scope: "legacy",
      },
    ]
  );
  assert.equal(found.length, 1);
  assert.ok(found[0]?.includes("offline-session-start"));
});

test("rejects stale offline exceptions, including missing files", async (t) => {
  const exceptions: readonly ConventionException[] = [
    {
      file: sessionFile,
      reason: "Existing fixture awaits test-code-quality.md P2.",
      rule: "offline-session-start",
      scope: "legacy",
    },
  ];
  await Promise.all(
    [{}, { [sessionFile]: "export {};" }].map(async (files) => {
      const found = await problems(t, files, exceptions);
      assert.equal(found.length, 1);
      assert.ok(found[0]?.includes("stale-test-exception"));
      assert.ok(found[0]?.includes("remove"));
    })
  );
});

test("intentional offline exceptions require an adjacent reason marker", async (t) => {
  const prefix = 'import { Sessions } from "../src/index.ts";\n';
  assert.deepEqual(
    await problems(t, {
      [sessionFile]: `${prefix}// test-convention-allow: Testing startup defaults with an injected fake.\nSessions.start({});`,
    }),
    []
  );
  await Promise.all(
    ["// test-convention-allow:", "// test-convention-allow"].map(
      async (marker) => {
        const found = await problems(t, {
          [sessionFile]: `${prefix}${marker}\nSessions.start({});`,
        });
        assert.ok(found.some((value) => value.includes("exception-reason")));
      }
    )
  );
  const found = await problems(t, {
    [sessionFile]: `${prefix}const text = "// test-convention-allow: not a comment";\nSessions.start({});`,
  });
  assert.equal(found.length, 1);
  assert.ok(found[0]?.includes("offline-session-start"));
});

const pdfFiles = [
  "packages/a/test/helpers/pdf.ts",
  "packages/b/test/helpers/pdf.ts",
  "app/Package/Tests/Examples/Copy.swift",
];
test("identical-test-file rejects duplicate helpers across test roots and languages", async (t) => {
  const found = await problems(
    t,
    Object.fromEntries(pdfFiles.map((file) => [file, "// identical bytes\n"]))
  );
  assert.equal(found.length, 3);
  assert.ok(found.every((value) => value.includes(":1: identical-test-file:")));
  assert.ok(found.every((value) => value.includes("approved test-support")));
});

test("duplicate exceptions allow only the exact group and reject a new copy", async (t) => {
  const files = Object.fromEntries(
    pdfFiles.map((file) => [file, "// identical bytes\n"])
  );
  const exceptions: readonly ConventionException[] = [
    {
      files: pdfFiles,
      reason: "Shared helper location awaits test-code-quality.md P1.",
      rule: "identical-test-file",
    },
  ];
  assert.deepEqual(await problems(t, files, exceptions), []);
  const found = await problems(
    t,
    { ...files, "scripts/new.test.ts": "// identical bytes\n" },
    exceptions
  );
  assert.ok(
    found.some((value) =>
      value.includes("scripts/new.test.ts:1: identical-test-file")
    )
  );
});

test("duplicate exceptions fail when any member stops duplicating", async (t) => {
  const exceptions: readonly ConventionException[] = [
    {
      files: pdfFiles,
      reason: "Shared helper location awaits test-code-quality.md P1.",
      rule: "identical-test-file",
    },
  ];
  const found = await problems(
    t,
    Object.fromEntries(pdfFiles.map((file) => [file, file])),
    exceptions
  );
  assert.equal(found.length, 1);
  assert.ok(found[0]?.includes("stale-test-exception"));
});

test("allowlist entries and Biome test suppressions require reasons", async (t) => {
  const found = await problems(t, { [sessionFile]: bypass }, [
    {
      file: sessionFile,
      reason: " ",
      rule: "offline-session-start",
      scope: "<module>",
    },
  ]);
  assert.ok(found.some((value) => value.includes("exception-reason")));
  await Promise.all(
    [
      "// biome-ignore lint/suspicious/noSkippedTests:",
      "// biome-ignore lint/suspicious/noFocusedTests:",
      "/* biome-ignore lint/suspicious/noSkippedTests: */",
      "// biome-ignore lint/suspicious/noSkippedTests",
    ].map(async (comment) => {
      const empty = await problems(t, {
        "scripts/probe.test.ts": `${comment}\ntest.skip("x", () => {});`,
      });
      assert.equal(empty.length, 1);
      assert.ok(empty[0]?.includes("exception-reason"));
      const rule = comment.includes("noSkippedTests")
        ? "noSkippedTests"
        : "noFocusedTests";
      assert.deepEqual(
        await problems(t, {
          "scripts/probe.test.ts": `// biome-ignore lint/suspicious/${rule}: Deliberately exercises the runner.\ntest.skip("x", () => {});`,
        }),
        []
      );
    })
  );
});

test("compares bytes, ignores production, dependencies and non-test scripts", async (t) => {
  assert.deepEqual(
    await problems(t, {
      "packages/a/src/first.ts": "export {};\n",
      "packages/a/test/first.ts": "export {};\n",
      "packages/a/test/node_modules/vendor.ts": "export {};\n",
      "packages/b/test/second.ts": "export {};\r\n",
      "scripts/helper.ts": "export {};\n",
    }),
    []
  );
});

test("checks the real workspace with its explicit grandfather list", async () => {
  assert.deepEqual(await checkTestConventions(process.cwd()), []);
});
