import assert from "node:assert/strict";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import type {
  Evidence,
  Preparation,
  RecordView,
  TranscriptEntry,
} from "@learning-harness/record";
import { admitSourceGrounded } from "@learning-harness/record";
import { memoryFolders } from "@learning-harness/sources";
import { catalogText } from "../src/probe-evidence.ts";
import { probeCheckTool, probePrepareTool } from "../src/probe-tools.ts";
import { WEB_PROMPT } from "../src/request.ts";
import { sourceFolder } from "./helpers/probe.ts";

async function cases<T>(
  values: readonly T[],
  run: (value: T) => Promise<void>
) {
  await Promise.all(values.map(run));
}
const goal = "Learn shared work.";
const learner: Evidence = {
  handle: "l1",
  id: "learner:goal:0-5",
  kind: "learner",
  quote: "Learn",
  target: "learner message",
};
function saved(details: unknown): TranscriptEntry {
  return {
    id: "saved",
    kind: "tool",
    message: {
      content: [],
      details,
      role: "toolResult",
      timestamp: 1,
      toolCallId: "old",
      toolName: "probe_prepare",
    },
    source: { assistantId: "old", ordinal: 0 },
    turn: "old",
  } as unknown as TranscriptEntry;
}
function preparation(evidence: readonly Evidence[]): Preparation {
  return {
    acceptedAt: 1,
    anchors: ["goal"],
    coverage: { gaps: [], notes: [], supported: [] },
    criteria: [
      {
        ability: "Explain",
        evidence,
        expectation: "Explain",
        id: "c1",
        mode: "sourced",
      },
    ],
    goal,
    id: "brief:old",
    protocol: 1,
    targetRevision: 1,
  };
}
async function context(t: TestContext, evidence?: readonly Evidence[]) {
  const root = await sourceFolder(t);
  const folders = memoryFolders();
  await folders.write({ folders: [root] });
  let packet = "";
  const scripted = faux([
    (ctx) => {
      packet = JSON.stringify(ctx.messages);
      return fauxAssistantMessage(
        JSON.stringify({ reason: "Supported", support: [1], verdict: "accept" })
      );
    },
  ]);
  const entries = [
    {
      id: "goal",
      kind: "user",
      message: { content: goal, role: "user", timestamp: 1 },
      origin: "learner",
    },
    ...(evidence
      ? [
          saved({
            kind: "probe-preparation",
            ok: true,
            preparation: preparation(evidence),
          }),
        ]
      : []),
    {
      id: "batch",
      kind: "assistant",
      message: fauxAssistantMessage(
        fauxToolCall("probe_prepare", {}, { id: "call" }),
        { stopReason: "toolUse" }
      ),
      questions: [],
      turn: "now",
    },
  ] as TranscriptEntry[];
  const view = { entries, mechanics: "choice" } as unknown as RecordView;
  return {
    access: {
      folders,
      protection: { home: join(root, "home"), protectedRoots: [] },
    },
    entries,
    packet: () => packet,
    root,
    runtime: scripted.runtime,
    turn: "now",
    view: () => view,
  };
}
function brief(anchors = ["l1"]) {
  return {
    anchors,
    coverage: {},
    criteria: [
      {
        ability: "Explain",
        evidence: [{ handle: "l1", quote: "Learn" }],
        expectation: "Explain",
        id: "c1",
        mode: "sourced",
      },
    ],
    goal,
  };
}
function check(extra: Record<string, unknown> = {}) {
  return {
    briefId: "brief:old",
    correctAnswer: "a",
    criterionId: "c1",
    explanation: "Learn",
    options: [
      { label: "Learn", value: "a" },
      { label: "Ignore", value: "b" },
    ],
    question: "What?",
    targetRevision: 1,
    tool: "probe",
    ...extra,
  };
}
const text = (r: { content: readonly { type: string; text?: string }[] }) =>
  r.content.map((c) => c.text ?? "").join("\n");

test("prepare accepts either revision name for commit, gap and reopen, and diagnoses missing/conflicting/stale values", async (t) => {
  await cases(["targetRevision", "expectedRevision"], async (alias) => {
    const ctx = await context(t);
    const tool = probePrepareTool(ctx);
    const commit = await tool.execute("call", {
      action: "commit",
      [alias]: 1,
      brief: brief(["l1: learner goal"]),
    });
    assert.equal(commit.isError, undefined, text(commit));
    assert.ok(text(commit).includes('"supportRef":1'));
    assert.ok(text(commit).includes('"criterionId":"c1"'));
    const reopen = await tool.execute("call", {
      action: "reopen",
      [alias]: 1,
      anchor: "l1 — goal",
      goal: "Learn more",
    });
    assert.equal(reopen.isError, undefined, text(reopen));
    ctx.entries.unshift(saved({ kind: "probe-gap-placeholder" }));
    // A saved failed listing is the existing no-folders witness, not inferred absence.
    ctx.entries.splice(1, 0, {
      id: "denied",
      kind: "tool",
      message: {
        content: [{ text: "no accessible allowed folders", type: "text" }],
        isError: true,
        toolName: "ls",
      },
    } as TranscriptEntry);
    const gap = await tool.execute("call", {
      action: "report_gap",
      [alias]: 1,
      priorAnchors: [],
      scope: "A gap",
    });
    assert.equal(gap.isError, undefined, text(gap));
  });
  const ctx = await context(t);
  const tool = probePrepareTool(ctx);
  await cases(
    [{}, { expectedRevision: 2, targetRevision: 1 }, { targetRevision: 2 }],
    async (params) => {
      const r = await tool.execute("call", {
        action: "commit",
        brief: brief(),
        ...params,
      });
      assert.equal(r.isError, true);
      assert.ok(text(r).includes("targetRevision: 1"), text(r));
    }
  );
  const same = await tool.execute("call", {
    action: "commit",
    brief: brief(),
    expectedRevision: 1,
    targetRevision: 1,
  });
  assert.equal(same.isError, undefined, text(same));
});

test("anchor refusals name each bad entry and the valid learner handles, while annotations are accepted", async (t) => {
  const ctx = await context(t);
  const r = await probePrepareTool(ctx).execute("call", {
    action: "commit",
    brief: brief(["l1", "w1 page", "l1oops", "a prose goal"]),
    targetRevision: 1,
  });
  assert.equal(r.isError, true);
  for (const value of [
    '"w1 page"',
    '"l1oops"',
    '"a prose goal"',
    "l1",
    "learner-supplied text",
    "criteria",
    "not anchors",
  ]) {
    assert.ok(text(r).includes(value), text(r));
  }
});

test("replacement remains explicit and tells the model the exact predecessor to repeat", async (t) => {
  const ctx = await context(t, [learner]);
  const tool = probePrepareTool(ctx);
  const refused = await tool.execute("call", {
    action: "commit",
    brief: brief(),
    targetRevision: 1,
  });
  assert.equal(refused.isError, true);
  assert.ok(text(refused).includes('predecessor: "brief:old"'), text(refused));
  assert.ok(text(refused).includes("Repeat"), text(refused));
  const accepted = await tool.execute("call", {
    action: "commit",
    brief: brief(),
    expectedRevision: 1,
    predecessor: "brief:old",
  });
  assert.equal(accepted.isError, undefined, text(accepted));
});

test("request catalog and declarations state each action's required fields and current values", async (t) => {
  const ctx = await context(t, [learner]);
  const catalog = catalogText(ctx.view());
  for (const value of [
    "targetRevision: 1",
    "commit",
    "brief",
    'predecessor: "brief:old"',
    "report_gap",
    "priorAnchors",
    "reopen",
    "anchor",
    "goal",
    "expectedRevision",
  ]) {
    assert.ok(catalog.includes(value), value);
  }
  const desc = probePrepareTool(ctx).description;
  for (const value of [
    "targetRevision",
    "expectedRevision",
    "brief",
    "priorAnchors",
    "predecessor",
  ]) {
    assert.ok(desc.includes(value), value);
  }
});

test("checks reuse accepted support when omitted or selected by position for every evidence kind", async (t) => {
  const seed = await context(t);
  const path = join(seed.root, "guide.md");
  const all: Evidence[] = [
    learner,
    {
      canonicalPath: path,
      end: 5,
      handle: "s1",
      id: "text:s1:0-5:hash",
      kind: "text",
      quote: "Learn",
      snapshotHash: "hash",
      start: 0,
      target: path,
      tool: "read",
    },
    {
      canonicalPath: path,
      contentHash: "hash",
      handle: "s1",
      id: "pdf:s1:hash:1:Learn",
      kind: "pdf",
      page: 1,
      quote: "Learn",
      target: path,
    },
    {
      end: 5,
      fetchedAt: "now",
      handle: "w1",
      id: "web:w1:0-5:hash",
      kind: "web",
      quote: "Learn",
      snapshotHash: "hash",
      start: 0,
      target: "https://example.com/",
      url: "https://example.com/",
    },
  ];
  await cases(
    all.flatMap((item) => [undefined, [1]].map((refs) => ({ item, refs }))),
    async ({ item, refs }) => {
      const ctx = await context(t, [item]);
      const before = structuredClone(ctx.entries);
      // Authorize the saved canonical snapshot's folder, not a reread of its contents.
      await ctx.access.folders.write({ folders: [seed.root] });
      const r = await probeCheckTool(ctx).execute(
        "call",
        check(refs ? { evidence: refs } : {})
      );
      assert.equal(r.isError, undefined, text(r));
      assert.ok(ctx.packet().includes("Learn"));
      assert.deepEqual(
        ctx.entries,
        before,
        "reusing support never rewrites accepted evidence"
      );
    }
  );
});

test("check revision aliases and support correction choices are actionable", async (t) => {
  const ctx = await context(t, [learner]);
  const tool = probeCheckTool(ctx);
  const { targetRevision: _targetRevision, ...byAlias } = check();
  const accepted = await tool.execute("call", {
    ...byAlias,
    expectedRevision: 1,
  });
  assert.equal(accepted.isError, undefined, text(accepted));
  await cases(
    [{}, { expectedRevision: 2, targetRevision: 1 }, { targetRevision: 2 }],
    async (revision) => {
      const r = await tool.execute("call", { ...byAlias, ...revision });
      assert.equal(r.isError, true);
      assert.ok(text(r).includes("targetRevision: 1"), text(r));
    }
  );
  await cases([[2], [{ handle: "l1", quote: "shared" }]], async (evidence) => {
    const r = await tool.execute("call", check({ evidence }));
    assert.equal(r.isError, true);
    for (const value of ["evidence: [1]", 'predecessor: "brief:old"']) {
      assert.ok(text(r).includes(value), text(r));
    }
  });
});

test("same-batch refusals instruct a new tool-call batch in the same turn", async (t) => {
  const ctx = await context(t);
  ctx.entries.push(
    saved({
      kind: "probe-target",
      ok: true,
      target: { anchors: ["goal"], goal, revision: 2 },
    })
  );
  const r = await probePrepareTool(ctx).execute("call", {
    action: "commit",
    brief: brief(),
    targetRevision: 1,
  });
  assert.equal(r.isError, true);
  assert.ok(text(r).includes("next assistant tool-call batch"), text(r));
  assert.ok(text(r).includes("same turn"), text(r));
  assert.ok(text(r).includes("targetRevision: 2"), text(r));
});

test("reused local support rechecks grants before the checker", async (t) => {
  await cases([undefined, [1]], async (refs) => {
    const ctx = await context(t);
    const path = join(ctx.root, "guide.md");
    const item: Evidence = {
      canonicalPath: path,
      end: 5,
      handle: "s1",
      id: "text:s1:0-5:hash",
      kind: "text",
      quote: "Learn",
      snapshotHash: "hash",
      start: 0,
      target: path,
      tool: "read",
    };
    ctx.entries.splice(
      1,
      0,
      saved({
        kind: "probe-preparation",
        ok: true,
        preparation: preparation([item]),
      })
    );
    await ctx.access.folders.write({ folders: [] });
    const r = await probeCheckTool(ctx).execute(
      "call",
      check(refs ? { evidence: refs } : {})
    );
    assert.equal(r.isError, true);
    assert.ok(text(r).includes("outside the current allowed folders"), text(r));
    assert.equal(ctx.packet(), "");
  });
});

test("record admission also corrects a mutation/card batch without ending the turn", async (t) => {
  const ctx = await context(t);
  const admitted = admitSourceGrounded({
    askedAt: 1,
    assistantId: "next",
    before: ctx.entries.slice(0, -1),
    mechanics: "choice",
    message: fauxAssistantMessage(
      [fauxToolCall("probe_prepare", {}), fauxToolCall("probe", {})],
      { stopReason: "toolUse" }
    ),
  });
  assert.equal(admitted.questions.length, 0);
  const reason = admitted.refusals.get(1) ?? "";
  assert.ok(reason.includes("next assistant tool-call batch"), reason);
  assert.ok(reason.includes("same turn"), reason);
});

test("web instructions require reading and naming a learner-named track", () => {
  for (const value of [
    "read its outline",
    "build the plan from its units",
    "source with its link",
    "when teaching",
  ]) {
    assert.ok(WEB_PROMPT.includes(value), value);
  }
});
