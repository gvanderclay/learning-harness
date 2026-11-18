import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { Type } from "typebox";
import { Value } from "typebox/value";
import { assertContractUnchanged, openAPI } from "../src/index.ts";
import { rootScratch } from "./support.ts";

const driftError = /differs/u;
const eventNames = [
  "agent_end",
  "agent_start",
  "error",
  "message_end",
  "question",
  "queued_steers",
  "session_deleted",
  "snapshot",
  "text_delta",
  "tool_call_end",
  "tool_call_start",
];
const componentSchema = Type.Object({
  discriminator: Type.Object({
    mapping: Type.Record(Type.String(), Type.String()),
    propertyName: Type.Literal("type"),
  }),
  oneOf: Type.Array(Type.Object({ $ref: Type.String() })),
});
const documentSchema = Type.Object({
  components: Type.Object({
    schemas: Type.Object({ StreamEvent: componentSchema }),
    securitySchemes: Type.Object({
      bearerAuth: Type.Object({
        scheme: Type.Literal("bearer"),
        type: Type.Literal("http"),
      }),
    }),
  }),
  openapi: Type.Literal("3.1.0"),
  paths: Type.Record(Type.String(), Type.Unknown()),
});

test("OpenAPI generation is deterministic, discriminated, and includes exactly the route contract", async () => {
  const first = await openAPI();
  assert.equal(await openAPI(), first);
  const document: unknown = JSON.parse(first);
  assert.ok(Value.Check(documentSchema, document));
  assert.deepEqual(Object.keys(document.paths).sort(), [
    "/health",
    "/v1/courses",
    "/v1/courses/{course}",
    "/v1/courses/{course}/lessons/{lesson}",
    "/v1/courses/{course}/lessons/{lesson}/attempt",
    "/v1/courses/{course}/lessons/{lesson}/attempts/{session}/result",
    "/v1/courses/{course}/lessons/{lesson}/claim",
    "/v1/courses/{course}/lessons/{lesson}/evidence",
    "/v1/courses/{course}/lessons/{lesson}/finish",
    "/v1/courses/{course}/lessons/{lesson}/retake",
    "/v1/courses/{course}/prepare-removal",
    "/v1/courses/{course}/remove",
    "/v1/labs",
    "/v1/learning-sessions",
    "/v1/review",
    "/v1/review/commands",
    "/v1/sessions/{id}",
    "/v1/sessions/{id}/abort",
    "/v1/sessions/{id}/commands",
    "/v1/sessions/{id}/commands/check",
    "/v1/sessions/{id}/events",
    "/v1/settings/allowed-folders",
    "/v1/settings/models",
    "/v1/settings/models/mistral-key",
    "/v1/settings/models/refresh",
    "/v1/settings/pdf-model",
    "/v1/settings/pdf-model/cancel",
  ]);
  for (const [suffix, method] of [
    ["evidence", "get"],
    ["attempts/{session}/result", "get"],
    ["claim", "post"],
    ["finish", "post"],
    ["retake", "post"],
  ]) {
    const route: unknown =
      document.paths[`/v1/courses/{course}/lessons/{lesson}/${suffix}`];
    assert.ok(route && typeof route === "object");
    assert.deepEqual(Object.keys(route), [method]);
  }
  const sessionRoute = document.paths["/v1/sessions/{id}"];
  assert.ok(sessionRoute && typeof sessionRoute === "object");
  assert.deepEqual(Object.keys(sessionRoute).sort(), ["delete", "get"]);
  const event = document.components.schemas.StreamEvent;
  assert.deepEqual(Object.keys(event.discriminator.mapping).sort(), eventNames);
  assert.deepEqual(
    event.oneOf.map((item) => item.$ref).sort(),
    Object.values(event.discriminator.mapping).sort()
  );
  assert.ok(
    event.oneOf.every((item) => item.$ref.startsWith("#/components/schemas/"))
  );
});

test("the committed v1 document is fresh and drift detection rejects changed bytes", async (t) => {
  const committed = join(
    import.meta.dirname,
    "..",
    "..",
    "..",
    "contract",
    "openapi.json"
  );
  await assertContractUnchanged(committed);
  await mkdir(rootScratch, { recursive: true });
  const scratch = await mkdtemp(join(rootScratch, "drift-"));
  t.after(() => rm(scratch, { force: true, recursive: true }));
  const changed = join(scratch, "openapi.json");
  await writeFile(changed, `${await readFile(committed, "utf8")} `);
  await assert.rejects(assertContractUnchanged(changed), driftError);
});
