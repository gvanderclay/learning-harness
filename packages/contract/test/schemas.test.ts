import assert from "node:assert/strict";
import { test } from "node:test";
import { Value } from "typebox/value";
import {
  CommandSchema,
  CreateLearningSchema,
  SavedLearningSessionSchema,
  StreamEventSchema,
  schemas,
} from "../src/index.ts";

const context = Object.fromEntries(
  schemas().map((schema) => {
    assert.ok("$id" in schema && typeof schema.$id === "string");
    return [schema.$id, schema];
  })
);

test("saved learning keeps the original property and required order", () => {
  const required = [
    "createdAt",
    "id",
    "mechanics",
    "phase",
    "revision",
    "updatedAt",
    "title",
  ];
  assert.deepEqual(SavedLearningSessionSchema.required, required);
  assert.deepEqual(Object.keys(SavedLearningSessionSchema.properties), [
    ...required,
    "waiting",
  ]);
});

test("saved learning accepts each waiting status and keeps it optional", () => {
  const saved = {
    createdAt: 1,
    id: "learning_session",
    mechanics: "choice",
    phase: "probe",
    revision: 1,
    title: "Understand caching",
    updatedAt: 2,
  };
  assert.equal(Value.Check(context, SavedLearningSessionSchema, saved), true);
  for (const waiting of ["answer", "reply", "retry"]) {
    assert.equal(
      Value.Check(context, SavedLearningSessionSchema, { ...saved, waiting }),
      true,
      waiting
    );
  }
  assert.equal(
    Value.Check(context, SavedLearningSessionSchema, {
      ...saved,
      waiting: "unknown",
    }),
    false
  );
});

function checkReferences(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    return;
  }
  if ("$ref" in value && typeof value.$ref === "string") {
    assert.ok(context[value.$ref], value.$ref);
  }
  for (const nested of Object.values(value)) {
    checkReferences(nested);
  }
}

test("the schema registry is unique and contains every referenced schema", () => {
  assert.equal(schemas().length, Object.keys(context).length);
  for (const schema of schemas()) {
    checkReferences(schema);
  }
});

test("commands are structurally strict without duplicating lenient answer policy", () => {
  const answer = {
    action: {
      answer: { dontKnow: true, kind: "submit", values: ["unknown"] },
      kind: "answer",
      question: '["assistant",0]',
    },
    id: "a",
  };
  assert.equal(Value.Check(context, CommandSchema, answer), true);
  assert.equal(
    Value.Check(context, CommandSchema, { ...answer, correct: true }),
    false
  );
  assert.equal(
    Value.Check(context, CommandSchema, {
      ...answer,
      action: {
        ...answer.action,
        answer: { confidence: "80", kind: "submit" },
      },
    }),
    false
  );
  assert.equal(
    Value.Check(context, CreateLearningSchema, {
      createId: "c",
      lab: "retired-lab-start",
      mechanics: "choice",
    }),
    false
  );
});

test("learning creation has no lab and rejects retired creation fields", () => {
  assert.equal(
    Value.Check(context, CreateLearningSchema, {
      createId: "c",
      mechanics: "choice",
    }),
    true
  );
  assert.ok(!context.CreateSession);
  assert.ok(!context.SavedSession);
});

test("tool completion requires identities and failure, without output fields", () => {
  const event = {
    failed: true,
    messageId: "result",
    occurrence: '["assistant",0]',
    turnId: "turn",
    type: "tool_call_end",
  };
  assert.equal(Value.Check(context, StreamEventSchema, event), true);
  for (const key of ["failed", "messageId", "occurrence", "turnId"]) {
    const incomplete: Record<string, unknown> = { ...event };
    delete incomplete[key];
    assert.equal(Value.Check(context, StreamEventSchema, incomplete), false);
  }
});

test("stream discriminants reject unknown variants and missing payloads", () => {
  assert.equal(
    Value.Check(context, StreamEventSchema, {
      assessment: { strands: [] },
      markerId: "h",
      type: "teacher_ready",
    }),
    false
  );
  assert.equal(
    Value.Check(context, StreamEventSchema, {
      turnId: "turn:m",
      type: "agent_start",
    }),
    true
  );
  assert.equal(
    Value.Check(context, StreamEventSchema, {
      type: "snapshot",
    }),
    false
  );
  assert.equal(
    Value.Check(context, StreamEventSchema, {
      arguments: "private",
      type: "toolcall_delta",
    }),
    false
  );
});
