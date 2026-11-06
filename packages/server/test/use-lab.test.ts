import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { FastifyInstance } from "fastify";
import {
  assessment,
  command,
  create,
  fixture,
  headers,
  lab,
  probeArgs,
  settled,
  snapshot,
} from "./support.ts";

const toolUse = { stopReason: "toolUse" } as const;
const spec = "# Cache stampede\n\n## Goal\n\nExplain fan-out.";

async function createLearning(app: FastifyInstance, createId: string) {
  const response = await app.inject({
    headers,
    method: "POST",
    payload: { createId, mechanics: "choice" },
    url: "/v1/learning-sessions",
  });
  assert.equal(response.statusCode, 201, response.body);
  return response.json<{ id: string }>().id;
}

test("use-lab: reading never associates; one explicit choice saves material once, replays, and refuses conflicts", async (t) => {
  const f = await fixture(t, [
    fauxAssistantMessage(fauxToolCall("probe_done", { assessment }), toolUse),
    fauxAssistantMessage("Saved."),
    fauxAssistantMessage(fauxToolCall("lab_read", { lab }), toolUse),
    fauxAssistantMessage("Cache-stampede could serve this; choose it or not."),
    fauxAssistantMessage("With the chosen lab, here is the experiment."),
    fauxAssistantMessage(fauxToolCall("probe", probeArgs), toolUse),
  ]);
  await mkdir(join(f.labs, "hot-keys"));
  await writeFile(join(f.labs, "hot-keys", "spec.md"), "# Hot keys\n");
  const id = await createLearning(f.app, "use-lab");
  assert.equal(
    (await command(f.app, id, "m1", { kind: "message", text: "Teach me." }))
      .statusCode,
    202
  );
  await settled(f.sessions, id);
  assert.equal(f.core.state.callCount, 4);
  const read = await snapshot(f.app, id);
  assert.ok(!("lab" in read), "reading a spec does not choose it");
  assert.deepEqual(
    read.history.filter((item) => item.kind === "lab-material"),
    [
      {
        id: read.history.find((item) => item.kind === "lab-material")?.id,
        kind: "lab-material",
        lab,
        source: "read",
        text: spec,
      },
    ]
  );

  const choose = { kind: "use-lab", lab };
  const accepted = await command(f.app, id, "use", choose);
  assert.equal(accepted.statusCode, 202, accepted.body);
  const receipt = accepted.json<{ turn: string | null }>();
  assert.ok(receipt.turn);
  await settled(f.sessions, id);
  assert.equal(f.core.state.callCount, 5);
  const chosen = await snapshot(f.app, id);
  assert.equal(chosen.lab, lab);
  assert.equal(chosen.title, "Teach me.");
  assert.equal(chosen.continuation, "teacher");
  const material = chosen.history.filter(
    (item) => item.kind === "lab-material" && item.source === "chosen"
  );
  assert.equal(material.length, 1);
  assert.ok(material[0]?.kind === "lab-material");
  assert.ok(material[0].text.endsWith(spec));

  const replay = await command(f.app, id, "use", choose);
  assert.equal(replay.statusCode, 202);
  assert.deepEqual(replay.json(), accepted.json());
  const reused = await command(f.app, id, "use", {
    kind: "use-lab",
    lab: "hot-keys",
  });
  assert.equal(reused.statusCode, 409);
  assert.equal(reused.json<{ code: string }>().code, "id-reused");
  const second = await command(f.app, id, "use-2", {
    kind: "use-lab",
    lab: "hot-keys",
  });
  assert.equal(second.statusCode, 409);
  assert.equal(second.json<{ code: string }>().code, "lab-already-associated");
  const same = await command(f.app, id, "use-3", choose);
  assert.equal(same.statusCode, 202);
  assert.equal(same.json<{ turn: string | null }>().turn, null);
  const after = await snapshot(f.app, id);
  assert.equal(
    after.history.filter(
      (item) => item.kind === "lab-material" && item.source === "chosen"
    ).length,
    1
  );
  assert.equal(f.core.state.callCount, 5, "replays and refusals start no turn");

  const fresh = await createLearning(f.app, "fresh");
  const missing = await command(f.app, fresh, "missing", {
    kind: "use-lab",
    lab: "nope",
  });
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.json<{ code: string }>().code, "missing");
  assert.ok(!("lab" in (await snapshot(f.app, fresh))));
  const path = await command(f.app, fresh, "path", {
    kind: "use-lab",
    lab: "../x",
  });
  assert.equal(path.statusCode, 400);
  await command(f.app, fresh, "m1", { kind: "message", text: "Another goal." });
  await settled(f.sessions, fresh);
  const blocked = await command(f.app, fresh, "use", choose);
  assert.equal(blocked.statusCode, 409);
  assert.equal(blocked.json<{ code: string }>().code, "pending-question");

  const legacy = await create(f.app, "legacy");
  const notLearning = await command(f.app, legacy, "use", choose);
  assert.equal(notLearning.statusCode, 409);
  assert.equal(notLearning.json<{ code: string }>().code, "not-learning");
  assert.equal(f.core.getPendingResponseCount(), 0);
});
