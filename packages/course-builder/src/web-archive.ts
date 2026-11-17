import { join } from "node:path";
import type { WebPage } from "@learning-harness/web";
import { Type } from "typebox";
import { atomicWrite, exists, sha256, writeJson } from "./storage.ts";

const foundSchema = Type.Object(
  {
    at: Type.String(),
    course: Type.String(),
    lesson: Type.String(),
    session: Type.String(),
  },
  { additionalProperties: false }
);
const webSchema = Type.Object(
  {
    found: Type.Optional(foundSchema),
    hash: Type.String(),
    openedAt: Type.String(),
    requestedUrl: Type.String(),
    title: Type.String(),
    url: Type.String(),
    version: Type.Literal(1),
  },
  { additionalProperties: false }
);
export interface FoundDuringLesson {
  at: string;
  course: string;
  lesson: string;
  session: string;
}

/** Builder format and identity; lesson fetches preserve an already saved copy and its provenance. */
export async function archiveWebPage(
  root: string,
  requestedUrl: string,
  page: Pick<WebPage, "url" | "title" | "markdown">,
  found?: FoundDuringLesson
): Promise<void> {
  const hash = sha256(`${page.url}\n${page.markdown}`);
  const stem = join(root, "archive/web", hash);
  if (found && (await exists(`${stem}.json`)) && (await exists(`${stem}.md`))) {
    return;
  }
  await atomicWrite(`${stem}.md`, page.markdown);
  await writeJson(`${stem}.json`, webSchema, {
    ...(found ? { found } : {}),
    hash,
    openedAt: found?.at ?? new Date().toISOString(),
    requestedUrl,
    title: page.title,
    url: page.url,
    version: 1,
  });
}
