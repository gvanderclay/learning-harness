import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import {
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { faux } from "@learning-harness/models";
import type { DurableInput } from "@learning-harness/record";
import { FolderFile } from "@learning-harness/sources";
import {
  measuredLabSpec,
  measuredStages,
  teachingResponse,
} from "../../../scripts/faux-teaching.ts";
import { history } from "../src/history.ts";
import { Sessions } from "../src/index.ts";
import {
  assessment,
  historical,
  id,
  labsDirectory,
  only,
  pending,
  promptsDirectory,
  send,
} from "./support.ts";

const prediction =
  "1 database fetch per expiry cohort; confidence 70%; because concurrent misses should share the in-flight promise.";
const yesNoPrediction =
  "Yes, the cohort will share a fetch; confidence 65%; because concurrent callers wait on one in-flight promise.";
const observations =
  "Synthetic fixture data: k6 p50 6 ms, p99 8 ms, errors 0%. I do not have the database-fetch log yet.";
const log =
  "Synthetic fixture data: event:1 database fetch starting at 00:00:05, 00:00:10, 00:00:15. This excerpt covers the three expiry windows I observed.";
const gap =
  "No gap in those three windows: my because predicted shared work and the excerpt has one fetch per window. It does not show what happens across multiple processes.";
const output = `${observations}\n${log}\n`;
const teaching: FauxResponseFactory = (context) => {
  const response = teachingResponse(context);
  assert.ok(response, "the saved handoff must use the teacher registry");
  return response;
};

// Scripted transport/storage coverage only: no model judgment, real metrics, lab execution,
// prediction-completeness validation, hidden-expectation proof or learner spec edits.
for (const mechanics of ["choice", "recall"] as const) {
  for (const evidence of [
    "paste",
    "granted file",
    "denied file",
    "grant and retry",
  ] as const) {
    test(`measured ${mechanics} journey saves ${evidence}, learner gap and transfer across reopen/replay`, async (t) => {
      const labs = await labsDirectory(t);
      const specPath = join(labs, "cache-stampede/spec.md");
      await writeFile(specPath, measuredLabSpec);
      const results = join(labs, "results");
      const outside = join(labs, "ungranted");
      await mkdir(results);
      await mkdir(outside);
      const grantedPath = join(results, "run.txt");
      const deniedPath = join(outside, "run.txt");
      await writeFile(grantedPath, output);
      const deniedContent =
        "PRIVATE DENIED FIXTURE CONTENT: must never reach tutor or history.";
      await writeFile(deniedPath, deniedContent);
      const folderPath = join(labs, "allowed.json");
      await writeFile(folderPath, JSON.stringify({ folders: [results] }));
      const sources = {
        folders: new FolderFile(folderPath),
        protectedRoots: [],
      };
      const start = async (initial: boolean) => {
        const scripted = faux([
          ...(initial
            ? [
                fauxAssistantMessage(
                  fauxToolCall("probe_done", { assessment }),
                  { stopReason: "toolUse" }
                ),
                fauxAssistantMessage("Your starting point is saved."),
              ]
            : []),
          ...Array.from({ length: 64 }, () => teaching),
        ]);
        const opened = await Sessions.start({
          labsDirectory: labs,
          models: scripted.runtime,
          promptsDirectory,
          sources,
        });
        t.after(() => opened.close());
        return { scripted, sessions: opened };
      };
      let active = await start(true);
      let session = await historical(
        active.sessions,
        labs,
        "experiment",
        mechanics
      );
      const goal =
        "MEASURED_RUN_FIXTURE: understand which cache-stampede claims a measured run can support.";
      await send(session, "goal", { kind: "message", text: goal });
      assert.equal(session.view().record.lab, undefined);
      await send(session, "route", {
        kind: "message",
        text: "Use that route.",
      });
      assert.equal(
        session.view().record.lab,
        undefined,
        "reading/recommending is not association"
      );
      const stableID = session.id;
      const commands = new Map<string, DurableInput>();
      const command = async (name: string, action: DurableInput) => {
        commands.set(name, action);
        const outcome = await send(session, name, action);
        assert.ok(outcome.kind === "accepted" && !outcome.replay);
      };
      const reopen = async (replayNames: string[]) => {
        const saved = history(session.view().record);
        const { entries } = session.view().record;
        await active.sessions.close();
        active = await start(false);
        session = await active.sessions.open(stableID);
        assert.equal(session.view().record.lab, "cache-stampede");
        assert.deepEqual(history(session.view().record), saved);
        assert.deepEqual(session.view().record.entries, entries);
        const beforeReplay = active.scripted.remainingResponses();
        for (const name of replayNames) {
          const action = commands.get(name);
          assert.ok(action);
          // biome-ignore lint/performance/noAwaitInLoops: Each replay must settle before checking the next saved command.
          const replay = await session.submit({ action, id: id(name) });
          assert.ok(replay.kind === "accepted" && replay.replay);
        }
        assert.equal(
          active.scripted.remainingResponses(),
          beforeReplay,
          "open and command replay never infer"
        );
        assert.deepEqual(history(session.view().record), saved);
        assert.deepEqual(session.view().record.entries, entries);
        assert.equal(await readFile(specPath, "utf8"), measuredLabSpec);
      };
      const answer = async (name: string, text: string) => {
        await command(name, {
          answer: { kind: "submit", text },
          kind: "answer",
          question: only(pending(session.view().record)),
        });
      };
      const pendingText = () =>
        only(
          session
            .view()
            .record.questions.filter((state) => state.kind === "pending")
        ).entry.face.text;
      await command("choose-lab", { kind: "use-lab", lab: "cache-stampede" });
      assert.equal(session.id, stableID);
      assert.equal(session.view().record.lab, "cache-stampede");
      assert.equal(pendingText(), measuredStages.prediction);
      const typedPrediction =
        mechanics === "choice" ? prediction : yesNoPrediction;
      await answer("prediction", typedPrediction);
      assert.equal(pending(session.view().record).length, 0);
      assert.ok(
        history(session.view().record).some(
          (item) =>
            item.kind === "text" && item.text === measuredStages.instructions
        )
      );
      // Reopen while waiting for external evidence, with no pending question.
      await reopen(["choose-lab", "prediction"]);
      if (evidence === "paste") {
        await command("observations", { kind: "message", text: observations });
        assert.equal(pendingText(), measuredStages.missing);
        // Reopen with the missing-log request pending, retaining the partial summary.
        await reopen(["observations", "prediction"]);
        await answer("logs", log);
      } else {
        const path = evidence === "granted file" ? grantedPath : deniedPath;
        await command("file", {
          kind: "message",
          text: `MEASURED_RUN_FILE: ${path}`,
        });
        const reads = history(session.view().record).filter(
          (item) => item.kind === "source-read"
        );
        const readResults = session
          .view()
          .record.entries.filter(
            (entry) =>
              entry.kind === "tool" && entry.message.toolName === "read"
          );
        const read = only(readResults);
        assert.ok(read.kind === "tool");
        if (evidence === "granted file") {
          assert.equal(read.message.isError, false);
          assert.deepEqual(read.message.content, [
            { text: output, type: "text" },
          ]);
          assert.deepEqual(
            reads.map(({ target, text, tool }) => ({ target, text, tool })),
            [{ target: grantedPath, text: output, tool: "read" }]
          );
          // History restores exactly the read output, not later contents at the same path.
          await writeFile(
            grantedPath,
            "Changed fixture file after the saved read.\n"
          );
          await reopen(["file", "prediction"]);
        } else {
          assert.equal(read.message.isError, true);
          assert.deepEqual(read.message.content, [
            {
              text: `Access denied: ${deniedPath} is outside the allowed folders, or no allowed folders are available. Use ls without a path to list allowed folders, or ask the learner to add the folder in Settings.`,
              type: "text",
            },
          ]);
          assert.equal(reads.length, 0);
          assert.equal(
            JSON.stringify(session.view().record.entries).includes(
              deniedContent
            ),
            false
          );
          assert.equal(pendingText(), measuredStages.denied);
          await reopen(["file", "prediction"]);
          if (evidence === "grant and retry") {
            await writeFile(deniedPath, output);
            assert.ok(
              (await sources.folders.write({ folders: [results, outside] })).ok
            );
            await answer("retry-file", `MEASURED_RUN_FILE: ${deniedPath}`);
            const savedReads = history(session.view().record).filter(
              (item) => item.kind === "source-read"
            );
            assert.deepEqual(
              savedReads.map(({ target, text }) => ({ target, text })),
              [{ target: deniedPath, text: output }]
            );
            await reopen(["file", "retry-file"]);
          } else {
            await answer("paste-after-denial", output);
          }
        }
      }
      assert.equal(pendingText(), measuredStages.gap);
      // The graded transfer must not exist until the learner gives their gap response.
      assert.equal(
        session
          .view()
          .record.questions.some((state) => state.entry.face.type === "check"),
        false
      );
      await answer("gap", gap);
      const transfer = only(
        session
          .view()
          .record.questions.filter((state) => state.kind === "pending")
      );
      assert.equal(
        transfer.entry.face.kind,
        mechanics === "choice" ? "probe" : "recall"
      );
      assert.equal(transfer.entry.face.nodeId, "shared");
      assert.equal(transfer.entry.face.type, "check");
      assert.equal(transfer.entry.face.text, measuredStages.transfer);
      const savedHistory = history(session.view().record);
      if (evidence === "paste") {
        assert.ok(
          savedHistory.some(
            (item) =>
              item.kind === "text" &&
              item.author === "learner" &&
              item.text === observations
          )
        );
        assert.ok(
          savedHistory.some(
            (item) =>
              item.kind === "question" &&
              item.answer?.kind === "ask" &&
              item.answer.text === log
          )
        );
      } else if (evidence === "denied file") {
        assert.ok(
          savedHistory.some(
            (item) =>
              item.kind === "question" &&
              item.answer?.kind === "ask" &&
              item.answer.text === output.trim()
          )
        );
      }
      assert.equal(
        JSON.stringify(savedHistory).includes("PRIVATE TEACHER"),
        false,
        "pending transfer key is private"
      );
      const savedPrediction = only(
        savedHistory.filter(
          (item) =>
            item.kind === "question" &&
            item.question.text === measuredStages.prediction
        )
      );
      assert.ok(
        savedPrediction.kind === "question" &&
          savedPrediction.answer?.kind === "ask"
      );
      assert.equal(savedPrediction.answer.text, typedPrediction);
      const savedGap = only(
        savedHistory.filter(
          (item) =>
            item.kind === "question" &&
            item.question.text === measuredStages.gap
        )
      );
      assert.ok(
        savedGap.kind === "question" && savedGap.answer?.kind === "ask"
      );
      assert.equal(savedGap.answer.text, gap);
      await reopen(["choose-lab", "prediction", "gap"]);
      await command("transfer", {
        answer:
          mechanics === "choice"
            ? {
                confidence: 70,
                kind: "submit",
                thinkingWhileReading: "The promise stays in one process.",
                values: ["local"],
              }
            : {
                kind: "submit",
                text: "At most one in-flight fetch per process for the key, because memory is separate.",
                thinkingWhileReading: "The promise stays in one process.",
              },
        kind: "answer",
        question: transfer.entry.id,
      });
      assert.equal(
        pending(session.view().record).length,
        1,
        "the closing choice is not another graded check"
      );
      assert.equal(session.view().recovery.kind, "none");
      assert.equal(
        session
          .view()
          .record.questions.find(
            (state) => state.entry.id === transfer.entry.id
          )?.kind,
        "answered"
      );
      assert.ok(
        history(session.view().record).some(
          (item) =>
            item.kind === "text" && item.text === measuredStages.complete
        )
      );
      await reopen(["transfer", "choose-lab"]);
    });
  }
}
