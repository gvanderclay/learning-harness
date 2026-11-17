import { join } from "node:path";
import { archiveText, loadPdf } from "./archive.ts";
import { referenceLabel } from "./chapter-page.ts";
import type { Course } from "./course.ts";
import type { Reference } from "./references.ts";

/** Resolve each course reference against the immutable archive, never the original path. */
export function lessonMaterial(
  root: string,
  course: Course,
  references: readonly Reference[]
) {
  return Promise.all(
    references.map(async (reference) => {
      const file = course.sources
        .find((source) => source.id === reference.source)
        ?.files.find((item) => item.path === reference.path);
      if (!file) {
        throw new Error(`Missing archived lesson reference: ${reference.path}`);
      }
      let text: string;
      if ("lines" in reference) {
        const lines = (await archiveText(root, file)).split("\n");
        if (reference.lines.end > lines.length) {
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
        if (reference.pages.end > pdf.pages.length) {
          throw new Error("Lesson reference exceeds archived pages.");
        }
        text = pdf.pages
          .slice(reference.pages.start - 1, reference.pages.end)
          .map((page) => `--- Page ${page.number} ---\n${page.markdown}`)
          .join("\n");
      } else {
        throw new Error(
          "Opened web pages are not built lesson references yet."
        );
      }
      return { label: referenceLabel(reference), text };
    })
  );
}
