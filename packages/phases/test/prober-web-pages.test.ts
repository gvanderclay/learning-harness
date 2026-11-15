import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import {
  loadLearningProbePrompt,
  loadSourceGroundedProbePrompt,
} from "../src/index.ts";

test("page-handle authoring explains web views, size fallback and unchanged local authority", async () => {
  const grounded = await loadSourceGroundedProbePrompt(
    resolve("packages/phases/prompts")
  );
  const baseline = await loadLearningProbePrompt(
    resolve("packages/phases/prompts")
  );
  for (const line of [
    'For a fetched web page, cite `{handle: "wN", view: "page"}`; the server supplies the saved markdown to the checker.',
    "If the framed packet exceeds 32768 UTF-8 bytes, nothing is truncated.",
    'Use `{handle: "wN", view: "sections", headings: [{heading: "Caching", occurrence: 1}]}` to select heading subtrees from the catalog.',
    "The checker already sees the cited web page or selected heading subtrees, including when an older brief cites a web quote.",
    "Local text evidence uses inclusive file line ranges within a saved read window; PDF evidence still requires an existing code-verified quote.",
  ]) {
    assert.ok(grounded.includes(line), line);
    assert.ok(!baseline.includes(line));
  }
});
