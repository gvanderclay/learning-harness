# Lesson code colouring: research summary (2026-11-08)

Key numbers from the 2026-11-08 research report (scratch `/tmp/lh-specs/code-colour-research-report.md`,
experiments in `/tmp/lh-code-colour/`), kept here because `/tmp` does not last. The owner's
choice is recorded in `decisions.md` §14, "Code colouring".

## Upstream

LearnHarness `713377f` colours code through Streamdown 2.5.0's `@streamdown/code` 1.1.1 plugin,
which uses **Shiki 3.23.0** (JavaScript regex engine, `forgiving: true`, github-light /
github-dark) and accepts its whole bundled registry: 235 grammars, 332 keys with aliases.
Upstream also shows line numbers and a copy button, and highlights partial fences while
streaming. Mermaid bypasses the highlighter.

## Measured options

Sizes are raw vendorable bytes (runtime + licence/notice files), minified browser IIFE, no source
maps. Timing: Apple M1 Max, Node 24.22.0, one 1,000-line / 69,779-byte TypeScript block, median of
7 warm synchronous highlight-to-HTML calls. Not WebKit frame times.

| Option | Bytes | 1,000-line block | Notes |
|---|---:|---:|---|
| Shiki full (upstream plugin) | 9,655,596 | 258 ms | Upstream's engine, grammars and themes |
| Shiki core + JS engine, 8 languages | 708,790 | 251 ms | Same tokens as full Shiki on the 8 languages tested |
| **highlight.js 11.12.0 common (36 languages)** | **168,546** | **18.9 ms** | GitHub palette available; different token boundaries from Shiki |
| Prism 1.30.0, 8 languages | 41,151 | 11.2 ms | Palette can be mapped |
| Lezer JS/TS | 136,619 | 27.9 ms | Custom palette, more parsers needed |
| starry-night 3.11.0 common | 3,554,665 | 157 ms | WASM; its default loader fetches from esm.sh |
| Tree-sitter WASM, TypeScript only | ≥1,789,937 | not timed | WASM/CSP work, queries per grammar |

Re-colouring 20 growing prefixes of the block took **2.68 s** with trimmed Shiki, **196 ms**
with highlight.js and **100 ms** with Prism. Shiki's token-only time was 10.6 ms at 40 lines,
25.1 ms at 100 lines and 238 ms at 1,000 lines.

The report recommended trimmed Shiki for upstream fidelity. It named highlight.js as the
fallback if the owner accepted different colouring for a smaller, faster engine. The owner
chose highlight.js.

## As shipped

`@highlightjs/cdn-assets` 11.12.0 `highlight.min.js` (the prebuilt common set, the same 36
languages as `highlight.js/lib/common`): 129,254 bytes plus its 1,514-byte BSD-3-Clause licence.
That is smaller than the report's 164,338-byte esbuild bundle of the same set. The token colours
are authored in `lesson.css`, so no theme CSS is vendored.

Not checked by the report: WKWebView startup, CPU and memory; DOM, layout and scroll cost;
pathological regex inputs; every grammar and colour combination.
