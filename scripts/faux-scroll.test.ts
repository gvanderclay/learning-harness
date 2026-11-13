import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import type { FauxResponseFactory } from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { Sessions } from "@learning-harness/session";
import { memoryFolders } from "@learning-harness/sources";
import { sourceFolder } from "../packages/session/test/helpers/probe.ts";
import {
  labsDirectory,
  promptsDirectory,
} from "../packages/session/test/support.ts";
import { scrollPreviewDispatch } from "./faux-dispatch.ts";
import { settlePreviewCommand } from "./faux-preview.ts";
import {
  prepareScrollPreview,
  scrollJourneyResponse,
  scrollResponse,
  scrollWebClient,
} from "./faux-scroll.ts";

const APPEND_PASSAGE = /Append \d+-08/u;

async function startScroll(
  t: Parameters<typeof labsDirectory>[0],
  responses: readonly FauxResponseFactory[],
  source: string
) {
  const scripted = faux(responses);
  const folders = memoryFolders();
  await folders.write({ folders: [source] });
  const sessions = await Sessions.start({
    labsDirectory: await labsDirectory(t),
    models: scripted.runtime,
    promptsDirectory,
    sources: { folders, protectedRoots: [] },
    web: scrollWebClient,
  });
  t.after(() => sessions.close());
  return { scripted, sessions };
}

test("actual scroll-preview dispatch prepares and checks a stamped probe before scroll teaching", async (t) => {
  const source = await sourceFolder(t);
  const journey = scrollJourneyResponse({
    path: join(source, "guide.md"),
    quote: "Single-flight collapses concurrent misses into one database read",
  });
  const dispatch: FauxResponseFactory = (context, options, state, model) =>
    scrollPreviewDispatch(
      journey,
      scrollResponse,
      context,
      options,
      state,
      model
    );
  const { sessions } = await startScroll(
    t,
    Array.from({ length: 40 }, () => dispatch),
    source
  );
  const id = await prepareScrollPreview(sessions);
  const session = await sessions.open(id);
  const { record } = session.view();
  assert.equal(record.probePolicy, "source-grounded");
  for (const name of ["ls", "read", "probe_prepare", "probe_question_check"]) {
    const saved = record.entries.find(
      (entry) => entry.kind === "tool" && entry.message.toolName === name
    );
    assert.ok(saved?.kind === "tool", `missing saved ${name}`);
    assert.equal(saved.message.isError, false, `failed ${name}`);
  }
  assert.equal(
    record.questions.some((item) => item.kind === "pending"),
    false
  );
  assert.ok(
    record.questions.some((item) => item.kind === "answered"),
    "the scroll preview answered its checked diagnostic"
  );
  assert.equal(
    record.entries.some((entry) => entry.kind === "probe-handoff"),
    true
  );
  // The same dispatch falls back to ordinary scroll teaching after the grounded journey.
  const feed = await session.watch();
  try {
    for await (const event of feed.events) {
      if (event.type === "snapshot") {
        const serialized = JSON.stringify(event.snapshot.history);
        assert.ok(serialized.includes("Passage-32"));
        assert.ok(serialized.includes("Explanation-12"));
        const tail = event.snapshot.history.slice(-10);
        const groups: string[][] = [];
        for (const item of tail) {
          if (item.kind === "source-read") {
            const last = groups.at(-1);
            if (last) {
              last.push(item.tool);
            } else {
              groups.push([item.tool]);
            }
          } else if (groups.at(-1)?.length) {
            groups.push([]);
          }
        }
        assert.deepEqual(
          groups.filter((group) => group.length),
          [["web_search", "web_fetch"], ["ls", "web_fetch"], ["web_fetch"]]
        );
        const pages = tail.filter(
          (item) => item.kind === "source-read" && item.tool === "web_fetch"
        );
        assert.equal(pages.length, 3);
        assert.ok(
          pages.every(
            (page) =>
              page.kind === "source-read" && page.title?.startsWith("Preview: ")
          )
        );
        assert.ok(
          tail.some(
            (item) =>
              item.kind === "text" &&
              item.text.includes("Synthetic web reading complete")
          )
        );
        return;
      }
    }
    assert.fail("Missing snapshot");
  } finally {
    feed.close();
  }
});

test("scroll preview saves a reveal and long history; append uses an ordinary message", async (t) => {
  const source = await sourceFolder(t);
  const journey = scrollJourneyResponse({
    path: join(source, "guide.md"),
    quote: "Single-flight collapses concurrent misses into one database read",
  });
  const { sessions, scripted } = await startScroll(
    t,
    Array.from({ length: 40 }, () => journey),
    source
  );
  const id = await prepareScrollPreview(sessions);
  const remaining = scripted.remainingResponses();
  const session = await sessions.open(id);
  const snapshot = async () => {
    const feed = await session.watch();
    try {
      for await (const event of feed.events) {
        if (event.type === "snapshot") {
          return event.snapshot;
        }
      }
      throw new Error("Missing snapshot");
    } finally {
      feed.close();
    }
  };
  const initial = await snapshot();
  const serialized = JSON.stringify(initial.history);
  assert.ok(serialized.includes("Passage-32"));
  assert.ok(serialized.includes("Explanation-12"));
  assert.equal(
    session.view().record.questions.some((item) => item.kind === "pending"),
    false
  );
  assert.ok(remaining > 0);
  await settlePreviewCommand(session, { kind: "message", text: "Append now" });
  const updated = await snapshot();
  assert.match(JSON.stringify(updated.history), APPEND_PASSAGE);
  assert.deepEqual(
    updated.history.slice(0, initial.history.length),
    initial.history
  );
  assert.equal(scripted.remainingResponses(), remaining - 1);
});
