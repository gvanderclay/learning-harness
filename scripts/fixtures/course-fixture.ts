import { join } from "node:path";

/** The invented course copied into faux learning folders and used by HTTP tests.
 * Its id is the builder's folder name, so the fixture folder is already a course. */
export const courseFixtureId = "tides-5f3a9c21";
export const courseFixtureWeb = {
  heading: "Local tidal range",
  page: "# Tide notes\nThis introduction is outside the selected section.\n\n## Local tidal range\nCoast shape can amplify tidal range.\n\n### A coastal example\nA narrow bay can have a larger tidal range than an open coast.\n\n## Other observations\nThis following section is not lesson material.\n",
  quote: "Coast shape can amplify tidal range.",
  section:
    "## Local tidal range\nCoast shape can amplify tidal range.\n\n### A coastal example\nA narrow bay can have a larger tidal range than an open coast.\n",
  url: "https://example.test/tide-notes",
} as const;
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
