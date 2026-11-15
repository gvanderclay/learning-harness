import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { RecordView, TranscriptEntry } from "@learning-harness/record";
import { memoryFolders, sourceTools } from "@learning-harness/sources";
import {
  catalogOf,
  type EvidenceRefInput,
  resolveEvidence,
} from "../src/probe-evidence.ts";
import { sourceFolder } from "./helpers/probe.ts";

async function savedRead(
  t: TestContext,
  text: string,
  offset = 1,
  limit?: number
): Promise<RecordView> {
  const directory = await sourceFolder(t, { "guide.md": text });
  const folders = memoryFolders();
  await folders.write({ folders: [directory] });
  const read = sourceTools({
    folders,
    protection: { home: directory, protectedRoots: [] },
  }).find((tool) => tool.name === "read");
  assert.ok(read);
  const result = await read.execute("read", {
    offset,
    path: join(directory, "guide.md"),
    ...(limit === undefined ? {} : { limit }),
  });
  assert.ok(!result.isError);
  const entry: TranscriptEntry = {
    id: "read-result",
    kind: "tool",
    message: {
      ...result,
      role: "toolResult",
      timestamp: 1,
      toolCallId: "read",
      toolName: "read",
    },
    source: { assistantId: "a1", ordinal: 0 },
    turn: "t1",
  } as unknown as TranscriptEntry;
  return { entries: [entry] } as unknown as RecordView;
}

function resolve(view: RecordView, ref: Omit<EvidenceRefInput, "handle">) {
  return resolveEvidence(view, [{ handle: "s1", ...ref }]);
}

test("inclusive file lines resolve inside a non-first saved read window, preserving CRLF, Unicode and exact legacy identity", async (t) => {
  const saved = await savedRead(
    t,
    "outside\r\n# Heading\r\nα😀 repeated\r\nα😀 repeated\r\nnot delivered",
    2,
    3
  );
  const resolved = resolve(saved, { lineEnd: 4, lineStart: 3 });
  assert.ok("evidence" in resolved);
  const [evidence] = resolved.evidence.evidence;
  assert.ok(evidence?.kind === "text");
  assert.equal(evidence.quote, "α😀 repeated\r\nα😀 repeated\r");
  assert.equal(evidence.start, "# Heading\r\n".length);
  assert.equal(
    evidence.end,
    "# Heading\r\nα😀 repeated\r\nα😀 repeated\r".length
  );
  assert.deepEqual(
    resolve(saved, { end: evidence.end, start: evidence.start }),
    resolved
  );
  assert.deepEqual(
    resolve(saved, { lineEnd: 4, lineStart: 3, quote: evidence.quote }),
    resolved
  );
  assert.equal(
    Object.hasOwn(
      resolve(saved, { lineEnd: 4, lineStart: 3, quote: "paraphrase" }),
      "error"
    ),
    true
  );
  assert.ok(catalogOf(saved)[0]?.label.includes("lines 2-4"));
});

test("line citations cannot escape the read window, mix offsets, select notices, or guess missing/fractional lines", async (t) => {
  const saved = await savedRead(t, "before\nfirst\nsecond\nafter", 2, 2);
  for (const ref of [
    { lineEnd: 2, lineStart: 1 },
    { lineEnd: 4, lineStart: 2 },
    { lineEnd: 2, lineStart: 3 },
    { lineEnd: 3, lineStart: 2.5 },
    { lineStart: 2 },
    { lineEnd: 3 },
    { end: 5, lineEnd: 3, lineStart: 2, start: 0 },
    { quote: "first" },
  ]) {
    const result = resolve(saved, ref);
    assert.ok("error" in result, JSON.stringify(ref));
  }
  assert.ok(
    "error" in
      resolve(await savedRead(t, "one\n\nthree"), { lineEnd: 2, lineStart: 2 })
  );
  const exact = resolve(saved, { lineEnd: 3, lineStart: 2 });
  assert.ok("evidence" in exact);
  const [span] = exact.evidence.evidence;
  assert.ok(span?.kind === "text");
  assert.equal(span.quote, "first\nsecond");
});

test("over-limit diagnostics name the complete lines that fit, using code points and separator costs", async (t) => {
  const saved = await savedRead(
    t,
    `outside\n${"😀".repeat(1000)}\n${"x".repeat(999)}\nlast`,
    2
  );
  const refused = resolve(saved, { lineEnd: 4, lineStart: 2 });
  assert.ok("error" in refused);
  assert.ok(refused.error.includes("lines 2-3 fit"), refused.error);
  const fits = resolve(saved, { lineEnd: 3, lineStart: 2 });
  assert.ok("evidence" in fits);
  const [span] = fits.evidence.evidence;
  assert.ok(span?.kind === "text");
  assert.equal([...span.quote].length, 2000);
  const single = resolve(await savedRead(t, "x".repeat(2001)), {
    lineEnd: 1,
    lineStart: 1,
  });
  assert.ok("error" in single);
  assert.ok(
    single.error.includes("no complete line fits starting at line 1"),
    single.error
  );
  const later = resolve(await savedRead(t, `a\n${"x".repeat(1999)}\ny\nz`), {
    lineEnd: 4,
    lineStart: 2,
  });
  assert.ok("error" in later);
  assert.ok(later.error.includes("lines 2-2 fit"), later.error);
});

test("display-prefixed quotes refuse specifically; source text that really starts N| still matches exactly", async (t) => {
  const saved = await savedRead(
    t,
    "outside\r\nfirst\r\n\tsecond|part\r\nlast",
    2,
    2
  );
  const expected = {
    error:
      'The quote for s1 includes the display line numbers; quote the text after the "N|" prefix on each line.',
  };
  for (const quote of [
    "2|first\r\n3|\tsecond|part\r",
    "999|wrong\n1000|also wrong",
    "2|first\r\n\tsecond|part\r",
  ]) {
    assert.deepEqual(
      resolve(saved, { lineEnd: 3, lineStart: 2, quote }),
      expected
    );
  }
  assert.ok(
    "evidence" in
      resolve(saved, {
        lineEnd: 3,
        lineStart: 2,
        quote: "first\r\n\tsecond|part\r",
      })
  );
  assert.ok(
    "evidence" in
      resolve(await savedRead(t, "7|literal"), {
        lineEnd: 1,
        lineStart: 1,
        quote: "7|literal",
      })
  );
});

test("a final empty file line is not content and legacy offsets still select exact sub-line spans", async (t) => {
  const saved = await savedRead(t, "first\nlast\n");
  const result = resolve(saved, { lineEnd: 3, lineStart: 2 });
  assert.ok("evidence" in result);
  const [span] = result.evidence.evidence;
  assert.ok(span?.kind === "text");
  assert.equal(span.quote, "last\n");
  assert.ok("error" in resolve(saved, { lineEnd: 3, lineStart: 3 }));
  const legacy = resolve(saved, { end: 9, quote: "as", start: 7 });
  assert.ok("evidence" in legacy);
  const [legacySpan] = legacy.evidence.evidence;
  assert.ok(legacySpan?.kind === "text");
  assert.equal(legacySpan.quote, "as");
});
