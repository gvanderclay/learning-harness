import { join } from "node:path";
import { archiveText, loadPdf } from "./archive.ts";
import { referenceLabel } from "./chapter-page.ts";
import type { Course } from "./course.ts";
import { openedWeb, type Reference } from "./references.ts";
import { headingsOf } from "./units.ts";

export class LessonMaterialError extends Error {}

async function webPages(root: string, references: readonly Reference[]) {
  const refs = references.filter((reference) => "heading" in reference);
  try {
    return refs.length
      ? await openedWeb(root, {
          opened: refs.map((reference) => reference.path),
        })
      : new Map<string, string>();
  } catch (error) {
    throw new LessonMaterialError(
      `Cannot load saved lesson reference: ${refs.map(referenceLabel).join("; ")}. The archived page is missing or unreadable.`,
      { cause: error }
    );
  }
}

function webMaterial(
  reference: Extract<Reference, { heading: string }>,
  pages: ReadonlyMap<string, string>
) {
  const label = referenceLabel(reference);
  const body = pages.get(reference.path);
  if (body === undefined) {
    throw new LessonMaterialError(
      `Cannot resolve lesson reference: ${label}. The saved page is missing or invalid.`
    );
  }
  // Use the builder’s own Markdown heading/subtree boundaries, including nested headings and fences.
  const heading = headingsOf(body).find(
    (item) => item.title === reference.heading
  );
  if (!heading) {
    throw new LessonMaterialError(
      `Cannot resolve lesson reference: ${label}. The heading is missing from the saved page.`
    );
  }
  return {
    label,
    text: body
      .split("\n")
      .slice(heading.start - 1, heading.end)
      .join("\n"),
  };
}

/** Resolve each course reference against the immutable archive, never the original path. */
export async function lessonMaterial(
  root: string,
  course: Course,
  references: readonly Reference[]
) {
  const pages = await webPages(root, references);
  return Promise.all(
    references.map(async (reference) => {
      const label = referenceLabel(reference);
      if ("heading" in reference) {
        return webMaterial(reference, pages);
      }
      try {
        const file = course.sources
          .find((source) => source.id === reference.source)
          ?.files.find((item) => item.path === reference.path);
        if (!file) {
          throw new Error("The reference is not in the archived sources.");
        }
        let text: string;
        if ("lines" in reference) {
          const lines = (await archiveText(root, file)).split("\n");
          if (
            reference.lines.start < 1 ||
            reference.lines.start > reference.lines.end ||
            reference.lines.end > lines.length
          ) {
            throw new Error("Lesson reference exceeds archived lines.");
          }
          text = lines
            .slice(reference.lines.start - 1, reference.lines.end)
            .map((line, index) => `${reference.lines.start + index}|${line}`)
            .join("\n");
        } else if ("pages" in reference) {
          const pdf = await loadPdf(
            join(root, "archive/pdf-text", file.hash, "text.json")
          );
          if (
            reference.pages.start < 1 ||
            reference.pages.start > reference.pages.end ||
            reference.pages.end > pdf.pages.length
          ) {
            throw new Error("Lesson reference exceeds archived pages.");
          }
          text = pdf.pages
            .slice(reference.pages.start - 1, reference.pages.end)
            .map((page) => `--- Page ${page.number} ---\n${page.markdown}`)
            .join("\n");
        } else {
          throw new LessonMaterialError(
            `Cannot resolve lesson reference: ${label}. Expected archived text lines or PDF pages.`
          );
        }
        return { label, text };
      } catch (error) {
        throw new LessonMaterialError(
          `Cannot resolve lesson reference: ${label}. The archived material is missing, unreadable or outside the saved range.`,
          { cause: error }
        );
      }
    })
  );
}
