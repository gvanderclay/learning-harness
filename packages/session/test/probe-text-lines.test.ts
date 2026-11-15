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

function resolve(
  view: RecordView,
  ref: Omit<EvidenceRefInput, "handle">,
  requestKind?: "probe" | "teacher" | "practice"
) {
  return resolveEvidence(view, [{ handle: "s1", ...ref }], requestKind);
}

const mismatch = {
  error:
    "Text evidence s1 does not match the saved delivered span. Copy the span exactly from the read result.",
};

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
  const stamped = { ...saved, contextLayout: "event-anchored" as const };
  const expected = {
    error:
      'The quote for s1 includes the display line numbers; quote the text after the "N|" prefix on each line.',
  };
  for (const quote of [
    "2|first\r\n3|\tsecond|part\r",
    "2|first\r\n\tsecond|part\r",
  ]) {
    assert.deepEqual(
      resolve(stamped, { lineEnd: 3, lineStart: 2, quote }, "probe"),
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

test("display-prefix advice is limited to stamped probe requests; all other mismatches keep main's exact error", async (t) => {
  const saved = await savedRead(t, "first\nsecond");
  const stamped = { ...saved, contextLayout: "event-anchored" as const };
  const ref = {
    lineEnd: 2,
    lineStart: 1,
    quote: "1|first\n2|second",
  };
  await Promise.all(
    [
      { name: "unstamped probe", requestKind: "probe" as const, view: saved },
      {
        name: "stamped teacher",
        requestKind: "teacher" as const,
        view: stamped,
      },
      {
        name: "stamped practice",
        requestKind: "practice" as const,
        view: stamped,
      },
      { name: "no request phase", requestKind: undefined, view: stamped },
    ].map(({ name, requestKind, view }) =>
      t.test(name, () => {
        assert.deepEqual(resolve(view, ref, requestKind), mismatch);
      })
    )
  );
});

test("stamped probe prefix advice requires stripping to match the cited span, including literal digit-bar source text", async (t) => {
  const saved = {
    ...(await savedRead(t, "1|literal\nother")),
    contextLayout: "event-anchored" as const,
  };
  assert.ok(
    "evidence" in
      resolve(saved, { lineEnd: 1, lineStart: 1, quote: "1|literal" }, "probe")
  );
  await t.test("literal prefix with a shifted range", () => {
    assert.deepEqual(
      resolve(saved, { lineEnd: 2, lineStart: 2, quote: "1|literal" }, "probe"),
      mismatch
    );
  });
  await t.test("stripped quote still differs", () => {
    assert.deepEqual(
      resolve(
        saved,
        { lineEnd: 2, lineStart: 1, quote: "999|wrong\n1000|also wrong" },
        "probe"
      ),
      mismatch
    );
  });
});

test("verifiably copied contiguous display lines diagnose the quote's actual range, including the terminal empty line", async (t) => {
  const saved = {
    ...(await savedRead(t, "first\nsecond\n")),
    contextLayout: "event-anchored" as const,
  };
  const quote = "1|first\n2|second\n3|";
  assert.deepEqual(
    resolve(saved, { lineEnd: 1, lineStart: 1, quote }, "probe"),
    {
      error:
        'The quote for s1 includes the display line numbers; quote the text after the "N|" prefix on each line. The quoted lines are 1-3, so lineStart and lineEnd must be exactly those.',
    }
  );
  const retry = resolve(
    saved,
    { lineEnd: 3, lineStart: 1, quote: "first\nsecond\n" },
    "probe"
  );
  assert.ok("evidence" in retry);
  const [evidence] = retry.evidence.evidence;
  assert.ok(evidence?.kind === "text");
  assert.equal(evidence.quote, "first\nsecond\n");
  assert.deepEqual(
    resolve(saved, { lineEnd: 1, lineStart: 1, quote: "3|" }, "probe"),
    mismatch,
    "an empty terminal line alone cannot be cited as visible support"
  );
  assert.ok("error" in resolve(saved, { lineEnd: 3, lineStart: 3 }, "probe"));
});

test("copied-display range advice verifies raw digit-bar lines and rejects gappy, reordered or invented display numbers", async (t) => {
  const saved = {
    ...(await savedRead(t, "1|literal\nsecond\nlast")),
    contextLayout: "event-anchored" as const,
  };
  assert.deepEqual(
    resolve(saved, { lineEnd: 2, lineStart: 2, quote: "1|1|literal" }, "probe"),
    {
      error:
        'The quote for s1 includes the display line numbers; quote the text after the "N|" prefix on each line. The quoted lines are 1-1, so lineStart and lineEnd must be exactly those.',
    }
  );
  const retry = resolve(
    saved,
    { lineEnd: 1, lineStart: 1, quote: "1|literal" },
    "probe"
  );
  assert.ok("evidence" in retry);
  const [evidence] = retry.evidence.evidence;
  assert.ok(evidence?.kind === "text");
  assert.equal(evidence.quote, "1|literal");
  await Promise.all(
    [
      "1|1|literal\n3|last",
      "2|second\n1|1|literal",
      "999|1|literal",
      "01|1|literal",
      "1|invented",
    ].map((quote) =>
      t.test(JSON.stringify(quote), () => {
        assert.deepEqual(
          resolve(saved, { lineEnd: 2, lineStart: 2, quote }, "probe"),
          mismatch
        );
      })
    )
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
