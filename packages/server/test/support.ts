import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestContext } from "node:test";
import {
  createFauxCore,
  type FauxResponseStep,
} from "@earendil-works/pi-ai/providers/faux";
import type { SnapshotWire } from "@learning-harness/contract";
import { Sessions } from "@learning-harness/session";
import { memoryFolders } from "@learning-harness/sources";
import type { FastifyInstance } from "fastify";
import { createServer } from "../src/app.ts";

/** Test startup never falls through to the machine-installed web client. */
export async function startSessions(
  input: Omit<Parameters<typeof Sessions.start>[0], "learningDirectory"> & {
    learningDirectory?: string;
  }
) {
  const learningDirectory =
    input.learningDirectory ?? join(input.labsDirectory, "../learning");
  await mkdir(learningDirectory, { recursive: true });
  return Sessions.start({
    ...input,
    learningDirectory,
    web: input.web ?? null,
  });
}

export const lab = "cache-stampede";
export const token = "test-per-launch-secret";
export const headers = { authorization: `Bearer ${token}` };
export const missingId = `learning_${"0".repeat(32)}`;
export const probeArgs = {
  correctAnswer: "many",
  explanation: "PRIVATE SOLUTION: each reader reaches the database.",
  options: [
    { label: "One database request", value: "one" },
    { label: "Many database requests", value: "many" },
  ],
  question: "What happens on concurrent cache misses?",
};
export const guide =
  "Single-flight collapses concurrent misses into one database read; later readers wait for that read.\n";

export const assessment = {
  forLearner:
    "- You can trace independent cache reads.\n- Your next step is to trace callers sharing a request.",
  strands: [{ assessment: "Understands fan-out.", strand: "expiry" }],
};
export const promptsDirectory = join(
  import.meta.dirname,
  "..",
  "..",
  "phases",
  "prompts"
);
export const rootScratch = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  ".scratch",
  "tmp"
);

export async function sourceFolder(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(rootScratch, "reference-"));
  t.after(() => rm(folder, { force: true, recursive: true }));
  await writeFile(join(folder, "guide.md"), guide);
  return folder;
}

/** Explicit pre-feature record for baseline mechanics (pending cards, lab association). */
export async function historicalSession(
  sessions: Sessions,
  labs: string,
  createId: string,
  mechanics: "choice" | "recall" = "choice"
): Promise<string> {
  const id = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", createId]))
    .digest("hex")
    .slice(0, 32)}`;
  const now = Date.now();
  await mkdir(join(labs, "../learning", "lessons"), { recursive: true });
  await writeFile(
    join(labs, "../learning", "lessons", `${id}.json`),
    JSON.stringify({
      commands: [],
      createdAt: now,
      createId,
      entries: [],
      id,
      kind: "learning",
      mechanics,
      revision: 1,
      turn: { kind: "none" },
      updatedAt: now,
      version: 2,
    })
  );
  await sessions.open(id as Parameters<Sessions["open"]>[0]);
  return id;
}

/** Explicit source-grounded record created before the answer-evidence creation stamp. */
export async function preGateLearning(
  labs: string,
  createId: string,
  mechanics: "choice" | "recall"
): Promise<void> {
  const id = `learning_${createHash("sha256")
    .update(JSON.stringify(["learning", createId]))
    .digest("hex")
    .slice(0, 32)}`;
  const now = Date.now();
  await mkdir(join(labs, "../learning", "lessons"), { recursive: true });
  await writeFile(
    join(labs, "../learning", "lessons", `${id}.json`),
    JSON.stringify({
      commands: [],
      createdAt: now,
      createId,
      entries: [],
      id,
      kind: "learning",
      mechanics,
      probePolicy: { kind: "source-grounded", version: 1 },
      revision: 1,
      turn: { kind: "none" },
      updatedAt: now,
      version: 2,
    })
  );
}
export async function fixture(
  t: TestContext,
  responses: FauxResponseStep[] = [],
  options: Parameters<typeof createFauxCore>[0] = {},
  pdf?: Parameters<typeof Sessions.start>[0]["pdf"],
  source?: string,
  web?: Parameters<typeof Sessions.start>[0]["web"]
) {
  await mkdir(rootScratch, { recursive: true });
  const root = await mkdtemp(join(rootScratch, "http-"));
  const labs = join(root, "labs");
  t.after(() => rm(root, { force: true, recursive: true }));
  await mkdir(join(labs, lab), { recursive: true });
  await writeFile(
    join(labs, lab, "spec.md"),
    "# Cache stampede\n\n## Goal\n\nExplain fan-out."
  );
  const core = createFauxCore({ tokenSize: { max: 32, min: 32 }, ...options });
  core.setResponses(responses);
  const models = {
    model: core.getModel(),
    stream: core.streamSimple,
    thinking: "off",
  } as const;
  const folders = memoryFolders();
  if (source) {
    await folders.write({ folders: [source] });
  }
  const sessions = await startSessions({
    ...(pdf ? { pdf } : {}),
    labsDirectory: labs,
    models,
    promptsDirectory,
    web: web ?? null,
    ...(source ? { sources: { folders, protectedRoots: [] } } : {}),
  });
  const app = await createServer({
    bearerToken: token,
    keepAliveMs: 20,
    sessions,
  });
  t.after(() => app.close());
  return { app, core, folders, labs, models, sessions };
}

export async function create(
  app: FastifyInstance,
  createId = "test-create"
): Promise<string> {
  const response = await app.inject({
    headers,
    method: "POST",
    payload: { createId, mechanics: "choice" },
    url: "/v1/learning-sessions",
  });
  assert.equal(response.statusCode, 201, response.body);
  const value: unknown = response.json();
  assert.ok(
    value &&
      typeof value === "object" &&
      "id" in value &&
      typeof value.id === "string"
  );
  return value.id;
}

export function command(
  app: FastifyInstance,
  session: string,
  id: string,
  action: unknown
) {
  return app.inject({
    headers,
    method: "POST",
    payload: { action, id },
    url: `/v1/sessions/${session}/commands`,
  });
}

export async function snapshot(
  app: FastifyInstance,
  id: string
): Promise<SnapshotWire> {
  const response = await app.inject({ headers, url: `/v1/sessions/${id}` });
  assert.equal(response.statusCode, 200, response.body);
  return response.json<SnapshotWire>();
}

export async function settled(sessions: Sessions, id: string): Promise<void> {
  const session = await sessions.open(validSessionId(id));
  const feed = await session.watch();
  try {
    for await (const event of feed.events) {
      if (event.type === "agent_end") {
        return;
      }
    }
    assert.fail("The feed ended before agent_end.");
  } finally {
    feed.close();
  }
}

const sessionIdPattern = /^learning_[0-9a-f]{32}$/u;

function validSessionId(value: string): Parameters<Sessions["open"]>[0] {
  function isId(id: string): id is Parameters<Sessions["open"]>[0] {
    return sessionIdPattern.test(id);
  }
  assert.ok(isId(value));
  return value;
}
