import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPdfQuotes } from "../src/quotes.ts";

const pages = [
  {
    label: "v",
    number: 1,
    rawText: "Dose 5 mg is not safe. Whitespace   here.",
  },
  { label: null, number: 2, rawText: "Other page." },
  { label: null, number: 3, rawText: "" },
];
const appendix = (items: unknown, separator = "") =>
  "Prose (p. 1).\n```pdf-quotes\n" +
  JSON.stringify(items) +
  "\n```\n" +
  separator +
  "Pages consulted: 1";
test("reader-shaped final accepts a blank separator without verifying nonmatching quotes", () => {
  // Synthetic only: mirror the captured final's structure, not its private book text.
  const items = [
    { page: 1, quote: "Dose 5 mg is not safe." },
    { page: 1, quote: "Dose 5 mg" },
    { page: 1, quote: "is not safe." },
    { page: 1, quote: "Whitespace here." },
    { page: 1, quote: "5 mg is not safe." },
    { page: 1, quote: "Dose 5 mg is safe." },
    { page: 1, quote: "Dose 5 mg is not safe!" },
  ];
  const prose =
    "### Source explanation\nSynthetic explanation (p. 1).\n\n" +
    "### Diagnostic question\nWhy is this unsafe (p. 1)?";
  const final =
    prose +
    "\n\n```pdf-quotes\n" +
    JSON.stringify(items, null, 2) +
    "\n```\n\nPages consulted: 1";
  const result = checkPdfQuotes(final, pages, new Set([1]));
  assert.deepEqual(
    result.quotes.map((quote) => quote.status),
    [...new Array(5).fill("verified"), "unverified", "unverified"]
  );
  assert.equal(result.prose, prose);
  assert.doesNotMatch(result.section, /WARNING/);
  assert.match(result.quotes[5]?.reason ?? "", /not found/);
  assert.match(result.quotes[6]?.reason ?? "", /not found/);
});

test("quotes only normalize whitespace; preserve numbers, case, punctuation and negation; labels are trusted code data", () => {
  const items = [
    { page: 1, quote: "Dose 5 mg is not safe." },
    { page: 1, quote: "Whitespace\n\there." },
    ...[
      "Dose 6 mg",
      "dose 5 mg",
      "Dose 5 mg is safe.",
      "Dose 5 mg is not safe!",
      "",
    ].map((quote) => ({ page: 1, quote })),
    { page: 2, quote: "Dose 5 mg" },
    { page: 99, quote: "x" },
    { page: 2, quote: "Other page." },
    { page: 3, quote: "picture" },
    { label: "fake", page: 1, quote: "Dose 5 mg", status: "verified" },
    null,
  ];
  const r = checkPdfQuotes(appendix(items, "\n \t\n"), pages, new Set([1, 3]));
  assert.deepEqual(
    r.quotes.map((x) => x.status),
    ["verified", "verified", ...new Array(11).fill("unverified")]
  );
  assert.equal(r.quotes[0]?.label, "v");
  assert.match(r.quotes[9]?.reason ?? "", /not actually consulted/);
  assert.match(r.quotes[10]?.reason ?? "", /No extracted text/);
  assert.match(r.quotes[11]?.reason ?? "", /Malformed entry/);
  assert.match(r.section, /UNVERIFIED/);
  assert.match(r.section, /substring only/i);
  assert.ok(!r.prose.includes("pdf-quotes"));
  assert.ok(!r.prose.includes("Pages consulted"));
});
test("appendix accepts adjacent or whitespace-only separator lines with LF and CRLF", () => {
  const items = [{ page: 1, quote: "Dose 5 mg is not safe." }];
  for (const newline of ["\n", "\r\n"]) {
    for (const separator of ["", "\n", "\n\n", " \t\n", "\t \n\n \t\n"]) {
      const text = appendix(items, separator).replaceAll("\n", newline);
      const result = checkPdfQuotes(text, pages, new Set([1]));
      assert.equal(result.quotes[0]?.status, "verified", JSON.stringify(text));
      assert.equal(result.prose, "Prose (p. 1).");
      assert.doesNotMatch(result.section, /WARNING/);
    }
    const empty = checkPdfQuotes(
      appendix([], " \t\n\n").replaceAll("\n", newline),
      pages,
      new Set([1])
    );
    assert.deepEqual(empty.quotes, []);
    assert.doesNotMatch(empty.section, /WARNING/);
    assert.match(empty.section, /No verified text quotes/);
  }
});

test("separator allowance preserves appendix uniqueness, position, JSON and size bounds", () => {
  const valid = appendix([{ page: 1, quote: "Dose 5 mg" }], "\n \t\n");
  for (const text of [
    valid.replace(
      "\nPages consulted:",
      "\nInterposed prose.\nPages consulted:"
    ),
    valid.replace(
      "\nPages consulted:",
      "\n \tNot whitespace.\nPages consulted:"
    ),
    `${valid}\nTrailing prose.`,
    appendix([{ page: 1, quote: "Dose 5 mg" }]).replace(
      "```\nPages consulted:",
      "```Pages consulted:"
    ),
    valid.replace("\nPages consulted:", "\n Pages consulted:"),
    valid.replace("\nPages consulted: 1", ""),
    `${valid}\n${valid}`,
    valid.replace("```pdf-quotes", "```pdf-quotes extra"),
    valid.replace("```pdf-quotes", " ```pdf-quotes"),
    appendix({ page: 1, quote: "Dose 5 mg" }, "\n"),
    appendix(new Array(41).fill({ page: 1, quote: "Dose 5 mg" }), "\n"),
    appendix([], "\n").replace("[]", "[not json]"),
    appendix([], "\n").replace("[]", `[${" ".repeat(24_000)}]`),
  ]) {
    const result = checkPdfQuotes(text, pages, new Set([1]));
    assert.match(result.section, /WARNING/, text.slice(0, 200));
    assert.deepEqual(result.quotes, []);
  }
  const overlong = checkPdfQuotes(
    appendix([{ page: 1, quote: "x".repeat(2001) }], "\n"),
    pages,
    new Set([1])
  );
  assert.equal(overlong.quotes[0]?.status, "unverified");
  assert.match(overlong.quotes[0]?.reason ?? "", /2000-character bound/);
});

test("missing, malformed, duplicate, oversized appendix warns; [] is not answer verification", () => {
  for (const text of [
    "Just prose",
    "Prose\n```pdf-quotes\nnot json\n```",
    appendix({ page: 1 }),
    appendix([]) + appendix([]),
    appendix(new Array(41).fill({ page: 1, quote: "Dose" })),
    appendix([{ page: 1, quote: "x".repeat(2001) }]),
  ]) {
    const r = checkPdfQuotes(text, pages, new Set([1]));
    assert.match(r.section, /WARNING|UNVERIFIED/);
    assert.ok(!r.quotes.some((q) => q.status === "verified"));
  }
  const empty = checkPdfQuotes(appendix([]), pages, new Set([1]));
  assert.match(empty.section, /No verified text quotes/);
  assert.match(empty.section, /not.*correctness/i);
});
