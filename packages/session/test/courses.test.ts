import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { type Course, CourseSchema } from "@learning-harness/course-builder";
import { Value } from "typebox/value";

const fixture = join(
  import.meta.dirname,
  "fixtures",
  "courses",
  "tides-5f3a9c21"
);

test("the invented fixture is a valid course with the features the routes must show", async () => {
  const raw: unknown = JSON.parse(
    await readFile(join(fixture, "course.json"), "utf8")
  );
  assert.ok(Value.Check(CourseSchema, raw));
  const course = raw as Course;
  assert.equal(course.course, "tides-5f3a9c21");
  assert.equal(course.goal, "Understand how tides work");
  assert.equal(course.level.milestones.length, 2);
  assert.equal(course.parts.length, 3);
  assert.ok(course.lessons.length >= 8);
  assert.ok(course.lessons.some((lesson) => lesson.checked.failedCheck));
  assert.ok(
    course.lessons.some((lesson) => lesson.checked.lesson.lab.type === "none")
  );
  assert.equal(course.joined.result.moves.length, 1);
  assert.equal(course.notBuilt.length, 1);
  assert.ok(course.leftOut.length > 0);
  assert.equal(course.joined.result.gaps.length, 1);
  assert.ok(
    course.lessons.some(
      (lesson) => lesson.checked.lesson.title.origin === "source"
    )
  );
});
