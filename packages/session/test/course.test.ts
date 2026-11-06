import assert from "node:assert/strict";
import { test } from "node:test";
import { RecordAccessError } from "@learning-harness/record";
import { courseTools } from "../src/course.ts";

const spec =
  "# Cache stampede\n\n## Goal\nExplain concurrent misses.\n\n## Predictions\nOld learner prediction, not new evidence.\n";
const invocation = (
  name: string,
  reader: Parameters<typeof courseTools>[0],
  input: unknown
) => {
  const tool = courseTools(reader).find((candidate) => candidate.name === name);
  assert.ok(tool);
  return tool.execute("call", input, new AbortController().signal);
};

test("course list exposes IDs and introduction only, without saved sessions or full specs", async () => {
  let reads = 0;
  const reader = {
    list: async () => [
      { id: "cache-stampede", sessions: ["PRIVATE OLD ASSESSMENT"], spec },
    ],
    readLab: () => {
      reads += 1;
      return Promise.resolve({ id: "cache-stampede", spec });
    },
  };
  const response = await invocation("lab_list", reader, {});
  assert.deepEqual(response.details, {
    labs: [
      {
        goal: "Explain concurrent misses.",
        id: "cache-stampede",
        name: "Cache stampede",
      },
    ],
    ok: true,
  });
  assert.equal(reads, 0);
  assert.equal(JSON.stringify(response).includes("PRIVATE"), false);
  assert.equal(
    JSON.stringify(response).includes("Old learner prediction"),
    false
  );
});

test("course read supplies exactly the bounded reader's spec as labelled reference material", async () => {
  const ids: string[] = [];
  const response = await invocation(
    "lab_read",
    {
      list: async () => [],
      readLab: (id) => {
        ids.push(id);
        return Promise.resolve({ id, spec });
      },
    },
    { lab: "cache-stampede" }
  );
  assert.deepEqual(ids, ["cache-stampede"]);
  assert.deepEqual(response.details, {
    material: { id: "cache-stampede", kind: "lab-spec", spec },
    ok: true,
  });
});

test("malformed and arbitrary-path reads never reach the store", async () => {
  let calls = 0;
  const reader = {
    list: () => {
      calls += 1;
      return Promise.resolve([]);
    },
    readLab: (id: string) => {
      calls += 1;
      return Promise.resolve({ id, spec });
    },
  };
  await Promise.all(
    [
      { lab: "../secret" },
      { lab: "/etc/passwd" },
      { lab: ".hidden" },
      { lab: "a", path: "/etc/passwd" },
      {},
    ].map(async (input) => {
      const response = await invocation("lab_read", reader, input);
      assert.equal(response.isError, true);
    })
  );
  assert.equal(
    (await invocation("lab_list", reader, { path: "/etc" })).isError,
    true
  );
  assert.equal(calls, 0);
});

test("missing/unsafe specs produce a correctable error without leaking paths", async () => {
  await Promise.all(
    (["missing-lab", "invalid-lab"] as const).map(async (reason) => {
      const response = await invocation(
        "lab_read",
        {
          list: async () => [],
          readLab: () =>
            Promise.reject(new RecordAccessError(reason, "PRIVATE PATH")),
        },
        { lab: "gone" }
      );
      assert.equal(response.isError, true);
      assert.equal(JSON.stringify(response).includes("PRIVATE PATH"), false);
      assert.ok(
        JSON.stringify(response.details).includes("continue without a lab")
      );
    })
  );
});

test("empty catalog is usable and unexpected failures are not disguised as no fit", async () => {
  const reader = {
    list: async () => [],
    readLab: () => Promise.reject(new Error("storage unavailable")),
  };
  assert.deepEqual((await invocation("lab_list", reader, {})).details, {
    labs: [],
    ok: true,
  });
  await assert.rejects(invocation("lab_read", reader, { lab: "a" }), {
    message: "storage unavailable",
  });
});
