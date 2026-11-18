import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { Sessions } from "../../packages/session/src/index.ts";
import { courseFixtureId } from "./course-fixture.ts";

// The hard-stop probe may only acquire the test runner's disposable session root.
const [, , root] = process.argv;
assert.ok(root);
const scratch = resolve(import.meta.dirname, "../../.scratch/tmp");
assert.ok(
  root.startsWith(`${scratch}${sep}session-`) && root.endsWith(`${sep}learning`)
);
assert.equal(await realpath(root), root);
const sessions = await Sessions.start({
  courseRemovalFault: (step) => {
    if (step === "quarantined") {
      process.kill(process.pid, "SIGKILL");
    }
  },
  labsDirectory: resolve(root, "../labs"),
  learningDirectory: root,
  models: () =>
    Promise.reject(new Error("This storage worker must not run inference.")),
  pdf: { modelDirectory: resolve(root, "../pdf-models") },
  promptsDirectory: resolve(
    import.meta.dirname,
    "../../packages/phases/prompts"
  ),
  web: null,
});
try {
  const page = await sessions.coursePage(courseFixtureId);
  assert.ok(page);
  const prepared = await sessions.prepareCourseRemoval(
    courseFixtureId,
    "delete",
    page.courseVersion
  );
  assert.ok(prepared);
  await sessions.removeCourse(courseFixtureId, "delete", prepared.confirmation);
  assert.fail("Expected SIGKILL at the quarantine checkpoint.");
} finally {
  await sessions.close();
}
