import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Context } from "@earendil-works/pi-ai";
import { fauxAssistantMessage } from "@earendil-works/pi-ai/providers/faux";
import type { LabsWire, SnapshotWire } from "@learning-harness/contract";
import { memoryFolders } from "@learning-harness/sources";
import { createServer } from "../src/app.ts";
import { groundedServerJourney, serverQuestions } from "./grounded.ts";
import {
  assessment,
  fixture,
  guide,
  headers,
  lab,
  preGateLearning,
  promptsDirectory,
  snapshot as readSnapshot,
  settled,
  sourceFolder,
  startSessions,
  command as submitCommand,
  token,
} from "./support.ts";

const goalConcrete = /Make the goal concrete —/u;
const goalStrands = /From the goal, what will the lesson depend on/u;
const noLab = /No lab is selected/u;
const selectedLabInstructions =
  /selected lab's Goal|check lab fit|whole selected lab spec/u;
const learningIdPattern = /^learning_[a-f0-9]{32}$/u;
const privateAnswer = /PRIVATE|correctAnswer|committedAnswer|explanation/u;

async function listen(
  app: Awaited<ReturnType<typeof fixture>>["app"]
): Promise<string> {
  await app.listen({ host: "127.0.0.1", port: 0 });
  const address = app.server.address();
  assert.ok(address && typeof address !== "string");
  return `http://127.0.0.1:${address.port}`;
}

for (const stopReason of ["aborted", "error", "stop"] as const) {
  test(`/v1/labs carries waiting for a ${stopReason} learning reply`, async (t) => {
    const f = await fixture(t, [
      fauxAssistantMessage("Saved reply.", { stopReason }),
      fauxAssistantMessage("Recovered reply."),
    ]);
    const creation = await f.app.inject({
      headers,
      method: "POST",
      payload: { createId: "reply-status", mechanics: "choice" },
      url: "/v1/learning-sessions",
    });
    assert.equal(creation.statusCode, 201);
    const { id } = creation.json<{ id: string }>();
    assert.equal(
      (
        await submitCommand(f.app, id, "opening", {
          kind: "message",
          text: "Learn caching.",
        })
      ).statusCode,
      202
    );
    await settled(f.sessions, id);
    const response = await f.app.inject({ headers, url: "/v1/labs" });
    assert.equal(response.statusCode, 200);
    const [summary] = response.json<LabsWire>().learningSessions;
    assert.ok(summary);
    const opened = await readSnapshot(f.app, id);
    if (stopReason === "aborted") {
      assert.equal(summary.waiting, "reply");
      assert.equal(opened.recovery.kind, "reply-aborted");
    } else if (stopReason === "error") {
      assert.equal(summary.waiting, "retry");
      assert.equal(opened.recovery.kind, "reply-failed");
    } else {
      assert.ok(!("waiting" in summary));
      assert.equal(opened.recovery.kind, "none");
    }
    assert.equal(f.core.state.callCount, 1, "discovery and open never infer");
    if (stopReason === "error") {
      assert.equal(
        (await submitCommand(f.app, id, "retry", { kind: "continue" }))
          .statusCode,
        202
      );
      await settled(f.sessions, id);
      const retried = await f.app.inject({ headers, url: "/v1/labs" });
      const [recovered] = retried.json<LabsWire>().learningSessions;
      assert.ok(recovered && !("waiting" in recovered));
      assert.equal(
        f.core.state.callCount,
        2,
        "only explicit Retry runs the tutor"
      );
    }
  });
}

async function request(base: string, path: string, payload?: unknown) {
  return await fetch(`${base}${path}`, {
    headers: { ...headers, "content-type": "application/json" },
    method: payload === undefined ? "GET" : "POST",
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    signal: AbortSignal.timeout(10_000),
  });
}

for (const mechanics of ["choice", "recall"] as const) {
  test(`loopback learning ${mechanics}: empty catalog, neutral create/open, exact goal, pending question, command check and durable resume`, async (t) => {
    const goal =
      "  I want to understand why cache misses fan out.\nNot a selected lab.  ";
    const source = await sourceFolder(t);
    // Explicit offline web capability makes this exact registry assertion independent
    // of installed optional platform binaries (web-reading-plan §3).
    const web = {
      fetch: () => Promise.reject(new Error("Unused web fetch fixture")),
      search: () => Promise.reject(new Error("Unused web search fixture")),
    };
    const teacher = (context: Context) => {
      const [system] = context.messages;
      assert.ok(
        system?.role === "system" && typeof system.content === "string"
      );
      assert.ok(system.content.includes("# The plan"));
      assert.deepEqual(
        (system.toolsAdded ?? []).map((tool) => tool.name),
        [
          mechanics === "choice" ? "quiz" : "explain",
          "ask_user_question",
          "plan_init",
          "lab_list",
          "lab_read",
          "read",
          "ls",
          "find",
          "grep",
          "pdf",
          "web_search",
          "web_fetch",
          "visual",
        ]
      );
      return fauxAssistantMessage("Here is how I would plan this.");
    };
    const journey = groundedServerJourney(
      {
        ability: "Explain why concurrent misses multiply database work",
        assessment,
        closingText: "Your starting-point assessment is saved.",
        expectation:
          "Names concurrent misses and the shared read later callers wait on.",
        goal: "Understand why cache misses fan out.",
        guide,
        guidePath: "guide.md",
        questions: serverQuestions,
      },
      teacher
    );
    let first = true;
    const guarded = (context: Parameters<typeof journey>[0]) => {
      if (first) {
        first = false;
        assert.equal(
          context.messages.length,
          2,
          "only leading system + exact ordinary opening"
        );
        const [system, opening] = context.messages;
        assert.ok(
          system?.role === "system" && typeof system.content === "string"
        );
        assert.match(system.content, goalConcrete);
        assert.match(system.content, goalStrands);
        assert.match(system.content, noLab);
        assert.doesNotMatch(system.content, selectedLabInstructions);
        assert.ok(opening?.role === "user");
        assert.equal(opening.content, goal);
      }
      return journey(context);
    };
    const f = await fixture(
      t,
      Array.from({ length: 12 }, () => guarded),
      {},
      undefined,
      source,
      web
    );
    await rm(join(f.labs, lab), { recursive: true });
    const base = await listen(f.app);
    const empty = await request(base, "/v1/labs");
    assert.equal(empty.status, 200);
    const emptyListing = (await empty.json()) as LabsWire;
    assert.deepEqual(emptyListing.labs, []);
    assert.deepEqual(emptyListing.learningSessions, []);
    assert.equal(emptyListing.unavailableLearningSessions, 0);
    assert.equal(f.core.state.callCount, 0);
    const creation = { createId: `learning-${mechanics}`, mechanics };
    // This durable-resume journey characterizes the earlier preparation-only policy.
    await preGateLearning(f.labs, creation.createId, mechanics);
    const created = await request(base, "/v1/learning-sessions", creation);
    assert.equal(created.status, 201);
    const { id } = (await created.json()) as { id: string };
    assert.match(id, learningIdPattern);
    const again = await request(base, "/v1/learning-sessions", creation);
    assert.deepEqual(await again.json(), { id });
    assert.equal(
      (
        await request(base, "/v1/learning-sessions", {
          ...creation,
          mechanics: mechanics === "choice" ? "recall" : "choice",
        })
      ).status,
      409
    );
    const initialResponse = await request(base, `/v1/sessions/${id}`);
    assert.equal(initialResponse.status, 200);
    const initial = (await initialResponse.json()) as SnapshotWire;
    assert.deepEqual(initial.history, []);
    assert.equal(initial.title, "New learning");
    assert.ok(!("lab" in initial));
    assert.equal(
      f.core.state.callCount,
      0,
      "browse/create/replay/open are inert"
    );

    const command = { action: { kind: "message", text: goal }, id: "opening" };
    assert.deepEqual(
      await (
        await request(base, `/v1/sessions/${id}/commands/check`, command)
      ).json(),
      { accepted: false }
    );
    const accepted = await request(
      base,
      `/v1/sessions/${id}/commands`,
      command
    );
    assert.equal(accepted.status, 202);
    const receipt = await accepted.json();
    await settled(f.sessions, id);
    assert.equal(
      f.core.state.callCount,
      6,
      "discovery, read, preparation, check and one diagnostic"
    );
    const snapshotResponse = await request(base, `/v1/sessions/${id}`);
    const snapshot = (await snapshotResponse.json()) as SnapshotWire;
    assert.ok(!("lab" in snapshot));
    assert.equal(
      snapshot.title,
      "I want to understand why cache misses fan out. Not a selected lab."
    );
    const question = snapshot.history.find((item) => item.kind === "question");
    assert.ok(question?.kind === "question");
    assert.doesNotMatch(JSON.stringify(snapshot), privateAnswer);
    assert.equal(
      (
        await request(base, `/v1/sessions/${id}/commands`, {
          action: { kind: "message", text: "new" },
          id: "blocked",
        })
      ).status,
      409
    );
    assert.deepEqual(
      await (
        await request(base, `/v1/sessions/${id}/commands/check`, command)
      ).json(),
      { accepted: true }
    );
    assert.equal(
      (
        await request(base, `/v1/sessions/${id}/commands/check`, {
          ...command,
          action: { kind: "message", text: "changed" },
        })
      ).status,
      409
    );
    assert.deepEqual(
      await (
        await request(base, `/v1/sessions/${id}/commands`, command)
      ).json(),
      receipt
    );
    assert.equal(f.core.state.callCount, 6);

    const path = join(f.labs, ".learning-harness", "sessions", `${id}.json`);
    await f.app.close();
    const raw = JSON.parse(await readFile(path, "utf8"));
    raw.turn = { command: "opening", id: "turn:opening", kind: "unfinished" };
    await writeFile(path, JSON.stringify(raw));
    const before = await readFile(path, "utf8");
    const resumedFolders = memoryFolders();
    await resumedFolders.write({ folders: [source] });
    const resumed = await startSessions({
      labsDirectory: f.labs,
      models: f.models,
      promptsDirectory,
      sources: { folders: resumedFolders, protectedRoots: [] },
      web,
    });
    const app = await createServer({ bearerToken: token, sessions: resumed });
    t.after(() => app.close());
    const nextBase = await listen(app);
    const listing = (await (
      await request(nextBase, "/v1/labs")
    ).json()) as LabsWire;
    assert.deepEqual(listing.labs, []);
    assert.equal(listing.learningSessions[0]?.id, id);
    assert.equal(listing.learningSessions[0]?.mechanics, mechanics);
    assert.equal(listing.learningSessions[0]?.title, snapshot.title);
    assert.equal(listing.learningSessions[0]?.waiting, "answer");
    assert.equal(
      await readFile(path, "utf8"),
      before,
      "discovery never repairs"
    );
    assert.doesNotMatch(JSON.stringify(listing), privateAnswer);
    const reopened = (await (
      await request(nextBase, `/v1/sessions/${id}`)
    ).json()) as SnapshotWire;
    assert.deepEqual(reopened.history, snapshot.history);
    assert.equal(f.core.state.callCount, 6, "resume does not infer");
    const answerFor = (
      questionId: string,
      values: string[],
      text?: string
    ) => ({
      action: {
        answer: {
          ...(mechanics === "choice" ? { confidence: 70 } : {}),
          kind: "submit",
          ...(text === undefined ? {} : { text }),
          values,
        },
        kind: "answer",
        question: questionId,
      },
      id: `answer-${questionId}`,
    });
    const firstAnswer = answerFor(
      question.id,
      mechanics === "choice" ? ["many"] : [],
      mechanics === "recall" ? "many" : undefined
    );
    assert.equal(
      (await request(nextBase, `/v1/sessions/${id}/commands`, firstAnswer))
        .status,
      202
    );
    await settled(resumed, id);
    assert.equal(
      f.core.state.callCount,
      9,
      "adaptive check and second diagnostic"
    );
    const afterFirst = (await (
      await request(nextBase, `/v1/sessions/${id}`)
    ).json()) as SnapshotWire;
    const nextQuestion = afterFirst.history.find(
      (item) => item.kind === "question" && item.answer === undefined
    );
    assert.ok(nextQuestion?.kind === "question");
    const secondAnswer = answerFor(
      nextQuestion.id,
      mechanics === "choice" ? ["wait"] : [],
      mechanics === "recall" ? "wait" : undefined
    );
    assert.equal(
      (await request(nextBase, `/v1/sessions/${id}/commands`, secondAnswer))
        .status,
      202
    );
    await settled(resumed, id);
    assert.equal(
      f.core.state.callCount,
      12,
      "probe conclusion, closing, then one automatic teacher turn"
    );
    const final = (await (
      await request(nextBase, `/v1/sessions/${id}`)
    ).json()) as SnapshotWire;
    assert.equal(final.phase, "plan");
    const finalListing = (await (
      await request(nextBase, "/v1/labs")
    ).json()) as LabsWire;
    assert.ok(finalListing.learningSessions[0]);
    assert.ok(!("waiting" in finalListing.learningSessions[0]));
    assert.equal(final.continuation, "teacher");
    assert.deepEqual(final.recovery, { kind: "none" });
    assert.ok(final.history.some((item) => item.kind === "handoff"));
    assert.equal(
      (
        await request(nextBase, `/v1/sessions/${id}/commands`, {
          action: { kind: "continue" },
          id: "nothing-to-continue",
        })
      ).status,
      409
    );
    assert.equal(f.core.getPendingResponseCount(), 0);
  });
}
