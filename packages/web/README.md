# Web reading

Backend-only Ketch adapter for [the approved slice](../../docs/web-reading-plan.md).
`ketch-cli` is pinned to **0.21.1**; no dependency build-script allowance is
needed. The session resolves its optional platform package relative to
`ketch-cli/package.json`, probes the native binary with `--version` once per
backend process, and omits both tools if resolution or launch fails. No
Homebrew binary or Node launcher is used. Children inherit the backend's
existing environment, including HOME; no KETCH_* allow-list additions.

`createWebClient` exposes awaited `search(query, limit?, signal?)` and
`fetch(url, signal?)`. Each query is a single argument after `--`; all flags
precede that delimiter, so a leading dash stays query text. Extra JSON fields and
successful stderr warnings are ignored; required fields must be strings.
Nonzero exits fail with stderr. Output is streamed without execFile's
maxBuffer; there is no app character cap, quota, domain rule, timeout or
`--no-cache`. Abort sends SIGTERM and waits for subprocess closure.

The final pre-check response's Content-Type selects extraction: `text/plain` and
`text/markdown` (case-insensitive, with optional parameters) use
`ketch scrape --raw --json` and save its `raw_html` body verbatim, keeping Markdown
headings and line breaks. Other or unknown types keep normal Markdown extraction.
Ketch 0.21.1 has no passthrough flag; missing raw output is an error, not a
fallback to the escaped/collapsed conversion (decision §53). As with the guard
below, the pre-check cannot guarantee the response type Ketch will later see.

## Guard boundary

Before scrape, accept HTTP(S) only, resolve all addresses, and refuse any
non-public answer using LearnHarness's address ranges plus IPv4-compatible
IPv6 `::/96`, deprecated site-local `fec0::/10` and Teredo `2001::/32` (review
additions for special-use/transition addresses). Check every redirect hop; a
repeated already-checked URL returns to Ketch without another request. This is
cycle detection, not a hop cap or timeout. Give Ketch the final pre-check URL. HTTP error responses (including
403) and transport failures after a successful address check still go to
Ketch. DNS failure is an error naming the host. Abort never falls through.

This is a **best-effort pre-check**, not connection-level SSRF protection.
DNS/redirect changes, configured Ketch rewrites, its automatic llms.txt probe,
and browser navigation/subresources can bypass it. The output URL is not a
verified Ketch landing URL. Ketch's own cache and silent 20 MiB response read
limit remain in effect. See plan §6 for the accepted limitations.

## Saved session results

Successful tools return one text block, `isError: false`, and these `details`.
These snapshots, not later network reads, are the input for assessment evidence.

```ts
// web_search: source.text and the text block are JSON.stringify(results, null, 2).
{
  ok: true,
  web: {
    query: string,
    results: { title: string, url: string, description: string }[]
  },
  source: { target: query, text: string, tool: "web_search" }
}

// web_fetch
{
  ok: true,
  web: {
    url: string,        // Ketch's url field after passing it the pre-check URL
    title: string,      // unmodified Ketch title; may be empty
    markdown: string,   // full delivered markdown, no truncation
    fetchedAt: string   // ISO timestamp when Ketch returned, not origin/cache age
  },
  source: {
    target: url,
    title: string,      // trimmed page title, or URL.host fallback
    text: string,       // title + "\n" + url + "\n\n" + markdown
    tool: "web_fetch"
  }
}
```

Failures return `isError: true`, `details: {ok: false}`, and
`web_search failed: ...` / `web_fetch failed: ...` as text. Turn cancellation
propagates instead of becoming an ordinary error result.

Public source-read history retains `tool`, `target`, `text` and (fetch only)
`title`. Search target is the query; fetch target is the URL. This supplies
native step labels without parsing the delivered text.

Fetched markdown is citable as private `web` evidence with `wN` handles. Cite
only `handle` and a short exact `quote` (a sentence or a few, well under the
existing 2,000-code-point evidence bound), not counted offsets or a whole section.
The server finds the first character-equivalent occurrence in
`details.web.markdown`, never the title/URL wrapper, and derives raw
markdown-relative spans. Only HTML references (`&lt;`, `&gt;`, `&amp;`, `&quot;`,
`&apos;`, `&nbsp;` and semicolon-terminated numeric references) are decoded, once,
for matching; case, whitespace and punctuation remain exact. The stored quote
is the raw page substring and the raw span bound still applies. Delivered tool
text is not decoded. Optional supplied numbers do not override the quote.
The full raw markdown remains the hash input;
body metadata above is not needed for citation resolution or legacy snapshots.
Absent quotes are refused with actionable prefix/divergence diagnostics, never
fuzzy matching; over-length quotes must be shortened. Searches join
discovery-only `dN` handles. No folder grant applies to a web snapshot;
mixed support retains local text/PDF grants. See
[`packages/record/README.md`](../record/README.md) for identity and span rules.
The app maps both tool kinds to grouped plain-text deliveries and specific web
working lines. Native-window visual acceptance, signed-app execution and the
owner learning-trial retry remain pending (plan §12 records the failed trial).

## Offline tests

`node --test packages/web/test/web.test.ts packages/web/test/guard.test.ts packages/session/test/web.test.ts`

Tests use an executable stub and a local HTTP fixture through test-only
DNS/transport injection. They never contact public hosts. A >1 MiB result
guards against accidental subprocess/output caps.
