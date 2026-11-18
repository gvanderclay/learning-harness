import assert from "node:assert/strict";
import { test } from "node:test";
import {
  type CourseProgressInput,
  type CourseProgressLesson,
  type CourseProgressMilestone,
  type CourseProgressOpenAttempt,
  type CourseProgressResult,
  type CourseProgressSeal,
  courseProgress,
} from "../src/course-progress.ts";

type Outcome = CourseProgressSeal["outcomes"][number];

const shown = "shown" as const;
const notShown = "not-shown" as const;
const unresolved = "unresolved" as const;
const noUpdate: null = null;

function seal(
  state: CourseProgressSeal["state"],
  outcomes: readonly Outcome[],
  session = "session-1"
): CourseProgressSeal {
  return { outcomes, session, state };
}

function open(
  updatedAt: number,
  session = "open-session"
): CourseProgressOpenAttempt {
  return { session, updatedAt };
}

function lesson(
  id: string,
  options: {
    readonly outcomeCount?: number;
    readonly claimed?: boolean;
    readonly open?: CourseProgressOpenAttempt;
    readonly sealed?: readonly CourseProgressSeal[];
  } = {}
): CourseProgressLesson {
  return {
    claimed: options.claimed ?? false,
    id,
    outcomeCount: options.outcomeCount ?? 2,
    ...(options.open === undefined ? {} : { open: options.open }),
    sealed: options.sealed ?? [],
  };
}

function defaultMilestones(
  lessons: readonly CourseProgressLesson[]
): readonly CourseProgressMilestone[] {
  return [{ id: "m1", lessons: lessons.map(({ id }) => id) }];
}

function reduce(
  lessons: readonly CourseProgressLesson[],
  milestones: readonly CourseProgressMilestone[] = defaultMilestones(lessons)
): CourseProgressResult {
  return courseProgress({ lessons, milestones });
}

test("an empty course has no lessons, milestones, look list or recommendation", () => {
  const result = courseProgress({ lessons: [], milestones: [] });
  assert.deepEqual([...result.lessons], []);
  assert.deepEqual([...result.milestones], []);
  assert.deepEqual(result.needsLook, []);
  assert.equal(result.recommended, null);
});

test("not started is start; a claim is a separate state that skips the recommendation; removing it restores not started", () => {
  const notStarted = reduce([lesson("c1-l1")]);
  assert.deepEqual(notStarted.lessons.get("c1-l1"), {
    action: "start",
    standing: null,
    state: "not-started",
  });
  assert.equal(notStarted.recommended, "c1-l1");
  assert.deepEqual(notStarted.milestones.get("m1"), {
    counts: {
      claimed: 0,
      done: 0,
      finishedWithGaps: 0,
      inProgress: 0,
      needsReview: 0,
      total: 1,
    },
    reached: false,
  });

  const claimed = reduce([lesson("c1-l1", { claimed: true })]);
  assert.deepEqual(claimed.lessons.get("c1-l1"), {
    action: "start",
    standing: null,
    state: "claimed",
  });
  assert.equal(claimed.recommended, null);
  assert.deepEqual(claimed.milestones.get("m1")?.counts, {
    claimed: 1,
    done: 0,
    finishedWithGaps: 0,
    inProgress: 0,
    needsReview: 0,
    total: 1,
  });
  assert.equal(claimed.milestones.get("m1")?.reached, false);
  assert.deepEqual(claimed.needsLook, []);

  const removed = reduce([lesson("c1-l1", { claimed: false })]);
  assert.equal(removed.lessons.get("c1-l1")?.state, "not-started");
});

test("a claim never overrides compatible evidence, an open attempt or gaps", () => {
  const gaps = reduce([
    lesson("c1-l1", {
      claimed: true,
      sealed: [seal("finished-with-gaps", [notShown, shown])],
    }),
  ]);
  assert.deepEqual(gaps.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-1",
    standing: "finished-with-gaps",
    state: "finished-with-gaps",
  });
  assert.deepEqual(gaps.milestones.get("m1")?.counts, {
    claimed: 0,
    done: 0,
    finishedWithGaps: 1,
    inProgress: 0,
    needsReview: 0,
    total: 1,
  });
  assert.deepEqual(gaps.needsLook, ["c1-l1"]);

  const done = reduce([
    lesson("c1-l1", {
      claimed: true,
      sealed: [seal("done", [shown, shown])],
    }),
  ]);
  assert.deepEqual(done.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-1",
    standing: "done",
    state: "done",
  });
  assert.equal(done.milestones.get("m1")?.counts.claimed, 0);
  assert.equal(done.milestones.get("m1")?.counts.done, 1);
  assert.equal(done.milestones.get("m1")?.reached, true);

  const opened = reduce([lesson("c1-l1", { claimed: true, open: open(10) })]);
  assert.deepEqual(opened.lessons.get("c1-l1"), {
    action: "carry-on",
    session: "open-session",
    standing: null,
    state: "in-progress",
  });
  assert.equal(opened.milestones.get("m1")?.counts.claimed, 0);
  assert.equal(opened.milestones.get("m1")?.counts.inProgress, 1);
  assert.equal(opened.recommended, "c1-l1");
});

test("independent partial successes do not add up to first Done", () => {
  const result = reduce([
    lesson("c1-l1", {
      outcomeCount: 3,
      sealed: [
        seal("finished-with-gaps", [shown, noUpdate, noUpdate], "session-1"),
        seal("finished-with-gaps", [noUpdate, shown, noUpdate], "session-2"),
        seal("finished-with-gaps", [noUpdate, noUpdate, shown], "session-3"),
      ],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-3",
    standing: "finished-with-gaps",
    state: "finished-with-gaps",
  });
  assert.equal(result.milestones.get("m1")?.counts.done, 0);
  assert.equal(result.milestones.get("m1")?.counts.finishedWithGaps, 1);
  assert.equal(result.milestones.get("m1")?.reached, false);
  assert.deepEqual(result.needsLook, ["c1-l1"]);
});

test("an empty complete seal cannot promote first Done", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("finished-with-gaps", [shown, noUpdate], "session-1"),
        seal("finished-with-gaps", [noUpdate, shown], "session-2"),
        seal("done", [noUpdate, noUpdate], "session-3"),
      ],
    }),
  ]);
  assert.equal(result.lessons.get("c1-l1")?.state, "finished-with-gaps");
  assert.equal(result.lessons.get("c1-l1")?.standing, "finished-with-gaps");
  assert.equal(result.milestones.get("m1")?.counts.done, 0);
  assert.equal(result.milestones.get("m1")?.reached, false);
});

test("a complete seal without every current outcome shown does not become Done", () => {
  const result = reduce([
    lesson("c1-l1", {
      outcomeCount: 3,
      sealed: [seal("done", [shown, noUpdate, noUpdate])],
    }),
  ]);
  assert.equal(result.lessons.get("c1-l1")?.state, "finished-with-gaps");
  assert.equal(result.milestones.get("m1")?.counts.done, 0);
  assert.equal(result.milestones.get("m1")?.reached, false);
});

test("a complete seal with one fresh status and all current outcomes shown establishes first Done", () => {
  const result = reduce([
    lesson("c1-l1", {
      outcomeCount: 3,
      sealed: [
        seal("finished-with-gaps", [shown, noUpdate, noUpdate], "session-1"),
        seal("finished-with-gaps", [noUpdate, shown, noUpdate], "session-2"),
        seal("done", [noUpdate, noUpdate, shown], "session-3"),
      ],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-3",
    standing: "done",
    state: "done",
  });
  assert.equal(result.milestones.get("m1")?.counts.done, 1);
  assert.equal(result.milestones.get("m1")?.reached, true);
  assert.deepEqual(result.needsLook, []);
});

test("Done survives a later finished-with-gaps retake with no new counted answer", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [noUpdate, noUpdate], "session-2"),
      ],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-2",
    standing: "done",
    state: "done",
  });
  assert.equal(result.milestones.get("m1")?.counts.done, 1);
  assert.equal(result.milestones.get("m1")?.counts.finishedWithGaps, 0);
  assert.equal(result.milestones.get("m1")?.reached, true);
  assert.deepEqual(result.needsLook, []);
});

test("Done survives a later empty complete retake", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("done", [noUpdate, noUpdate], "session-2"),
      ],
    }),
  ]);
  assert.equal(result.lessons.get("c1-l1")?.state, "done");
  assert.equal(result.lessons.get("c1-l1")?.session, "session-2");
  assert.equal(result.milestones.get("m1")?.reached, true);
});

test("a fresh scored miss moves Done to Needs review and un-reaches the milestone", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [notShown, noUpdate], "session-2"),
      ],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-2",
    standing: "needs-review",
    state: "needs-review",
  });
  assert.deepEqual(result.milestones.get("m1")?.counts, {
    claimed: 0,
    done: 0,
    finishedWithGaps: 0,
    inProgress: 0,
    needsReview: 1,
    total: 1,
  });
  assert.equal(result.milestones.get("m1")?.reached, false);
  assert.deepEqual(result.needsLook, ["c1-l1"]);
  assert.equal(result.recommended, null);
});

test("an unresolved fresh status blocks credit and moves Done to Needs review without becoming a gap", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [unresolved, noUpdate], "session-2"),
      ],
    }),
  ]);
  assert.equal(result.lessons.get("c1-l1")?.state, "needs-review");
  assert.equal(result.lessons.get("c1-l1")?.standing, "needs-review");
  assert.equal(result.milestones.get("m1")?.counts.needsReview, 1);
  assert.equal(result.milestones.get("m1")?.counts.finishedWithGaps, 0);
  assert.deepEqual(result.needsLook, ["c1-l1"]);
});

test("an empty complete seal does not restore Needs review after a regression", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [notShown, noUpdate], "session-2"),
        seal("done", [noUpdate, noUpdate], "session-3"),
      ],
    }),
  ]);
  assert.equal(result.lessons.get("c1-l1")?.state, "needs-review");
  assert.equal(result.lessons.get("c1-l1")?.session, "session-3");
  assert.equal(result.milestones.get("m1")?.counts.needsReview, 1);
  assert.equal(result.milestones.get("m1")?.counts.done, 0);
  assert.equal(result.milestones.get("m1")?.reached, false);
});

test("a later complete seal with fresh scored evidence restores Done", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [notShown, noUpdate], "session-2"),
        seal("done", [shown, noUpdate], "session-3"),
      ],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-3",
    standing: "done",
    state: "done",
  });
  assert.equal(result.milestones.get("m1")?.counts.done, 1);
  assert.equal(result.milestones.get("m1")?.reached, true);
  assert.deepEqual(result.needsLook, []);
});

test("after a real Done, fresh per-outcome evidence can restore Done without another complete seal", () => {
  const result = reduce([
    lesson("c1-l1", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [notShown, noUpdate], "session-2"),
        seal("finished-with-gaps", [shown, noUpdate], "session-3"),
      ],
    }),
  ]);
  assert.equal(result.lessons.get("c1-l1")?.state, "done");
  assert.equal(result.lessons.get("c1-l1")?.standing, "done");
  assert.equal(result.milestones.get("m1")?.reached, true);
});

test("opening a retake keeps the prior Done standing and the milestone reached", () => {
  const result = reduce([
    lesson("c1-l1", {
      open: open(20, "session-2"),
      sealed: [seal("done", [shown, shown], "session-1")],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "carry-on",
    session: "session-2",
    standing: "done",
    state: "in-progress",
  });
  assert.deepEqual(result.milestones.get("m1")?.counts, {
    claimed: 0,
    done: 1,
    finishedWithGaps: 0,
    inProgress: 1,
    needsReview: 0,
    total: 1,
  });
  assert.equal(result.milestones.get("m1")?.reached, true);
  assert.equal(result.recommended, "c1-l1");
});

test("opening a retake with prior gaps keeps the gap and lists it for another look", () => {
  const result = reduce([
    lesson("c1-l1", {
      open: open(20, "session-2"),
      sealed: [seal("finished-with-gaps", [notShown, shown], "session-1")],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "carry-on",
    session: "session-2",
    standing: "finished-with-gaps",
    state: "in-progress",
  });
  assert.equal(result.milestones.get("m1")?.counts.finishedWithGaps, 1);
  assert.equal(result.milestones.get("m1")?.counts.inProgress, 1);
  assert.equal(result.milestones.get("m1")?.reached, false);
  assert.deepEqual(result.needsLook, ["c1-l1"]);
});

test("needsLook follows milestone path order, not input or session order", () => {
  const result = reduce(
    [
      lesson("c2-l1", {
        sealed: [seal("finished-with-gaps", [notShown, shown], "session-1")],
      }),
      lesson("c1-l2", {
        sealed: [seal("finished-with-gaps", [shown, notShown], "session-2")],
      }),
      lesson("c1-l1", {
        sealed: [
          seal("done", [shown, shown], "session-3"),
          seal("finished-with-gaps", [notShown, noUpdate], "session-4"),
        ],
      }),
    ],
    [
      { id: "m1", lessons: ["c1-l1", "c1-l2"] },
      { id: "m2", lessons: ["c2-l1"] },
    ]
  );
  assert.deepEqual(result.needsLook, ["c1-l1", "c1-l2", "c2-l1"]);
});

test("recommended follows milestone path order for the next unstarted lesson", () => {
  const result = reduce(
    [lesson("c1-l2"), lesson("c2-l1"), lesson("c1-l1")],
    [
      { id: "m1", lessons: ["c1-l1", "c1-l2"] },
      { id: "m2", lessons: ["c2-l1"] },
    ]
  );
  assert.equal(result.recommended, "c1-l1");
});

test("recommended prefers the latest open attempt and breaks a timestamp tie by lesson id", () => {
  const tied = reduce(
    [
      lesson("c2-l1", { open: open(30, "session-c2") }),
      lesson("c1-l1", { open: open(30, "session-c1") }),
    ],
    [
      { id: "m2", lessons: ["c2-l1"] },
      { id: "m1", lessons: ["c1-l1"] },
    ]
  );
  assert.equal(tied.recommended, "c1-l1");

  const newer = reduce(
    [
      lesson("c2-l1", { open: open(31, "session-c2") }),
      lesson("c1-l1", { open: open(30, "session-c1") }),
    ],
    [
      { id: "m2", lessons: ["c2-l1"] },
      { id: "m1", lessons: ["c1-l1"] },
    ]
  );
  assert.equal(newer.recommended, "c2-l1");
});

test("a claimed lesson is skipped in favour of the next unstarted lesson", () => {
  const result = reduce([lesson("c1-l1", { claimed: true }), lesson("c1-l2")]);
  assert.equal(result.recommended, "c1-l2");
});

test("an open attempt is recommended before the first unstarted lesson", () => {
  const result = reduce([
    lesson("c1-l1"),
    lesson("c1-l2", { open: open(10, "session-2") }),
  ]);
  assert.equal(result.recommended, "c1-l2");
});

test("all finished or claimed lessons leave no recommendation", () => {
  const result = reduce([
    lesson("c1-l1", { sealed: [seal("done", [shown, shown])] }),
    lesson("c1-l2", {
      sealed: [seal("finished-with-gaps", [notShown, shown])],
    }),
    lesson("c1-l3", { claimed: true }),
  ]);
  assert.equal(result.recommended, null);
  assert.deepEqual(result.needsLook, ["c1-l2"]);
});

test("milestone counts use standing and state without double-counting one lesson", () => {
  const result = reduce([
    lesson("c1-l1", { sealed: [seal("done", [shown, shown])] }),
    lesson("c1-l2", {
      sealed: [seal("finished-with-gaps", [notShown, shown])],
    }),
    lesson("c1-l3", {
      sealed: [
        seal("done", [shown, shown], "session-1"),
        seal("finished-with-gaps", [notShown, noUpdate], "session-2"),
      ],
    }),
    lesson("c1-l4", { claimed: true }),
    lesson("c1-l5", { open: open(10) }),
    lesson("c1-l6"),
  ]);
  assert.deepEqual(result.milestones.get("m1"), {
    counts: {
      claimed: 1,
      done: 1,
      finishedWithGaps: 1,
      inProgress: 1,
      needsReview: 1,
      total: 6,
    },
    reached: false,
  });
});

test("two attempts for one lesson never inflate a milestone count", () => {
  const result = reduce(
    [
      lesson("c1-l1", {
        sealed: [
          seal("done", [shown, shown], "session-1"),
          seal("done", [shown, shown], "session-2"),
        ],
      }),
    ],
    [{ id: "m1", lessons: ["c1-l1", "c1-l1"] }]
  );
  assert.deepEqual(result.milestones.get("m1"), {
    counts: {
      claimed: 0,
      done: 1,
      finishedWithGaps: 0,
      inProgress: 0,
      needsReview: 0,
      total: 1,
    },
    reached: true,
  });
});

test("a missing milestone lesson keeps the total honest and cannot reach the milestone", () => {
  const result = reduce(
    [lesson("c1-l1", { sealed: [seal("done", [shown, shown])] })],
    [{ id: "m1", lessons: ["c1-l1", "missing"] }]
  );
  assert.deepEqual(result.milestones.get("m1"), {
    counts: {
      claimed: 0,
      done: 1,
      finishedWithGaps: 0,
      inProgress: 0,
      needsReview: 0,
      total: 2,
    },
    reached: false,
  });
});

test("a zero-outcome lesson cannot become Done or reach its milestone", () => {
  const result = reduce([
    lesson("c1-l1", {
      outcomeCount: 0,
      sealed: [seal("done", [])],
    }),
  ]);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-1",
    standing: "finished-with-gaps",
    state: "finished-with-gaps",
  });
  assert.equal(result.milestones.get("m1")?.counts.done, 0);
  assert.equal(result.milestones.get("m1")?.reached, false);
});

test("a malformed complete seal cannot grant full credit", () => {
  const short = reduce([
    lesson("c1-l1", {
      sealed: [seal("done", [shown])],
    }),
  ]);
  assert.equal(short.lessons.get("c1-l1")?.state, "finished-with-gaps");
  assert.equal(short.milestones.get("m1")?.reached, false);

  const unknown = {
    outcomes: [shown, "unknown"],
    session: "session-1",
    state: "done",
  } as unknown as CourseProgressSeal;
  const ignored = reduce([lesson("c1-l1", { sealed: [unknown] })]);
  assert.equal(ignored.lessons.get("c1-l1")?.state, "finished-with-gaps");
  assert.equal(ignored.milestones.get("m1")?.reached, false);
});

test("duplicate lesson entries are reduced once", () => {
  const result = reduce(
    [
      lesson("c1-l1", { sealed: [seal("done", [shown, shown])] }),
      lesson("c1-l1", { claimed: true }),
    ],
    [{ id: "m1", lessons: ["c1-l1", "c1-l1"] }]
  );
  assert.equal(result.lessons.size, 1);
  assert.deepEqual(result.lessons.get("c1-l1"), {
    action: "take-again",
    session: "session-1",
    standing: "done",
    state: "done",
  });
  assert.deepEqual(result.milestones.get("m1")?.counts, {
    claimed: 0,
    done: 1,
    finishedWithGaps: 0,
    inProgress: 0,
    needsReview: 0,
    total: 1,
  });
  assert.equal(result.milestones.get("m1")?.reached, true);
});

test("the input type stays structural and reducer-owned", () => {
  const input: CourseProgressInput = {
    lessons: [lesson("c1-l1")],
    milestones: [{ id: "m1", lessons: ["c1-l1"] }],
  };
  assert.equal(courseProgress(input).recommended, "c1-l1");
});
