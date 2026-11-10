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
const appendix = (items: unknown) =>
  "Prose (p. 1).\n```pdf-quotes\n" +
  JSON.stringify(items) +
  "\n```\nPages consulted: 1";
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
  const r = checkPdfQuotes(appendix(items), pages, new Set([1, 3]));
  assert.deepEqual(
    r.quotes.map((x) => x.status),
    ["verified", "verified", ...new Array(11).fill("unverified")]
  );
  assert.equal(r.quotes[0]?.label, "v");
  assert.match(r.section, /UNVERIFIED/);
  assert.match(r.section, /substring only/i);
  assert.ok(!r.prose.includes("pdf-quotes"));
  assert.ok(!r.prose.includes("Pages consulted"));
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
