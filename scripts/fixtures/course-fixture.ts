import { join } from "node:path";

/** The invented course copied into faux learning folders and used by HTTP tests.
 * Its id is the builder's folder name, so the fixture folder is already a course. */
export const courseFixtureId = "tides-5f3a9c21";
export const courseFixtureDirectory = join(
  import.meta.dirname,
  "..",
  "..",
  "packages",
  "session",
  "test",
  "fixtures",
  "courses",
  courseFixtureId
);
