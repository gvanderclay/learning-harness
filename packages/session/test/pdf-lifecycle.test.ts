import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import { MODEL } from "@learning-harness/pdf-search";
import { sourceTools } from "@learning-harness/sources";
import { Sessions } from "../src/index.ts";
import { tinyPdf } from "./helpers/tiny-pdf.ts";
import { id, labsDirectory, promptsDirectory, send } from "./support.ts";

const denied = /protected|Access denied/u;
async function privateRoot() {
  await mkdir(resolve(".scratch/tmp"), { recursive: true });
  return await mkdtemp(resolve(".scratch/tmp/pdf-lifecycle-"));
}

test("all configured PDF roots stay private through an allowed parent and symlinks; inside-course stores are refused", async (t) => {
  const labs = await labsDirectory(t);
  const root = await privateRoot();
  t.after(() => rm(root, { force: true, recursive: true }));
  const pdf = {
    modelDirectory: join(root, "models"),
    storeDirectory: join(root, "store"),
  };
  const manager = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    pdf,
    promptsDirectory,
  });
  t.after(() => manager.close());
  await Promise.all(
    [pdf.storeDirectory, pdf.modelDirectory].map((path) => mkdir(path))
  );
  await Promise.all(
    [pdf.storeDirectory, pdf.modelDirectory].map((path) =>
      writeFile(join(path, "private.txt"), "PRIVATE")
    )
  );
  await manager.sources.folders.write({ folders: [root] });
  await symlink(
    join(pdf.modelDirectory, "private.txt"),
    join(root, "alias.txt")
  );
  const read = sourceTools(manager.sources).find(
    (tool) => tool.name === "read"
  );
  assert.ok(read);
  await Promise.all(
    [
      join(pdf.storeDirectory, "private.txt"),
      join(pdf.modelDirectory, "private.txt"),
      join(root, "alias.txt"),
    ].map(async (path) => {
      const result = await read.execute("private", { path });
      assert.equal(result.isError, true);
      assert.match(JSON.stringify(result.content), denied);
    })
  );
  await assert.rejects(
    Sessions.start({
      labsDirectory: labs,
      models: faux([]).runtime,
      pdf: { ...pdf, modelDirectory: join(labs, "cache") },
      promptsDirectory,
    }),
    Error
  );
  await symlink(labs, join(root, "course-alias"));
  await assert.rejects(
    Sessions.start({
      labsDirectory: labs,
      models: faux([]).runtime,
      pdf: { ...pdf, storeDirectory: join(root, "course-alias", "cache") },
      promptsDirectory,
    }),
    Error
  );
});

test("tutor Abort drains a nested reader but not independent consent; shutdown drains acquisition and releases lease even if semantic disposal fails", async (t) => {
  const labs = await labsDirectory(t);
  const root = await privateRoot();
  t.after(() => rm(root, { force: true, recursive: true }));
  const path = join(labs, "source.pdf");
  await writeFile(
    path,
    tinyPdf([{ runs: [{ text: "Synthetic.", x: 72, y: 700 }] }])
  );
  const readerStarted = Promise.withResolvers<void>();
  let readerSignal: AbortSignal | undefined;
  let acquisitionSignal: AbortSignal | undefined;
  const models = faux([
    fauxAssistantMessage(fauxToolCall("pdf", { path, question: "read" }), {
      stopReason: "toolUse",
    }),
    async (_context, options) => {
      readerSignal = options?.signal;
      assert.ok(readerSignal);
      readerStarted.resolve();
      await new Promise<void>((finish) =>
        readerSignal?.addEventListener("abort", () => finish(), { once: true })
      );
      readerSignal.throwIfAborted();
      return fauxAssistantMessage("unreachable");
    },
  ]).runtime;
  const pdf = {
    embedding: {
      calculateInputLength: () => 0,
      dispose: () => Promise.reject(new Error("injected disposal failure")),
      embed: () => Promise.resolve([]),
    },
    model: {
      acquire: async (signal: AbortSignal) => {
        acquisitionSignal = signal;
        await new Promise<void>((finish) =>
          signal.addEventListener("abort", () => finish(), { once: true })
        );
        signal.throwIfAborted();
      },
      readiness: () => Promise.resolve("missing" as const),
    },
    modelDirectory: join(root, "models"),
    storeDirectory: join(root, "store"),
  };
  const manager = await Sessions.start({
    labsDirectory: labs,
    models,
    pdf,
    promptsDirectory,
  });
  await manager.sources.folders.write({ folders: [labs] });
  const session = await manager.createLearning({
    createId: "abort",
    mechanics: "choice",
  });
  await session.submit({
    action: { kind: "message", text: "Read." },
    id: id("goal"),
  });
  await readerStarted.promise;
  manager.pdfModel.start({
    id: "approved-settings",
    revision: MODEL.revision,
    sha256: MODEL.sha256,
  });
  await session.abort();
  assert.equal(readerSignal?.aborted, true);
  assert.equal(acquisitionSignal?.aborted, false);
  assert.equal(session.view().recovery.kind, "reply-aborted");
  await assert.rejects(manager.close(), Error);
  assert.equal(acquisitionSignal?.aborted, true);
  const reopened = await Sessions.start({
    labsDirectory: labs,
    models: faux([]).runtime,
    pdf: {
      modelDirectory: pdf.modelDirectory,
      storeDirectory: pdf.storeDirectory,
    },
    promptsDirectory,
  });
  await reopened.close();
});

test("a nested reader stops on current-policy revocation without another reader request", async (t) => {
  const labs = await labsDirectory(t);
  const root = await privateRoot();
  t.after(() => rm(root, { force: true, recursive: true }));
  const path = join(labs, "source.pdf");
  await writeFile(
    path,
    tinyPdf([{ runs: [{ text: "Synthetic evidence.", x: 72, y: 700 }] }])
  );
  let manager: Sessions;
  const models = faux([
    fauxAssistantMessage(fauxToolCall("pdf", { path, question: "read" }), {
      stopReason: "toolUse",
    }),
    async () => {
      await manager.sources.folders.write({ folders: [] });
      return fauxAssistantMessage(fauxToolCall("pdf_extract", { pages: "1" }), {
        stopReason: "toolUse",
      });
    },
    fauxAssistantMessage("The source is no longer allowed."),
  ]);
  manager = await Sessions.start({
    labsDirectory: labs,
    models: models.runtime,
    pdf: {
      modelDirectory: join(root, "models"),
      storeDirectory: join(root, "store"),
    },
    promptsDirectory,
  });
  t.after(() => manager.close());
  await manager.sources.folders.write({ folders: [labs] });
  const session = await manager.createLearning({
    createId: "revoke",
    mechanics: "choice",
  });
  await send(session, "goal", { kind: "message", text: "Read." });
  assert.equal(models.remainingResponses(), 0);
  const result = session
    .view()
    .record.entries.find(
      (e) => e.kind === "tool" && e.message.toolName === "pdf"
    );
  assert.ok(result?.kind === "tool" && result.message.isError);
  assert.match(JSON.stringify(result.message.content), denied);
});
