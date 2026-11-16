import { join } from "node:path";
import { loadPdf } from "./archive.ts";
import type { Build } from "./schema.ts";

/** Catalogue capability, not credential resolution; inspect only planned PDF ranges. */
export async function checkerImageNotice(
  root: string,
  build: Build,
  models = build.models
) {
  if (models.checker.images !== false || !build.plan) {
    return;
  }
  const ids = new Set(build.plan.chapters.flatMap((c) => c.units));
  const units = build.units.filter((u) => ids.has(u.id) && u.kind === "pdf");
  for (const source of build.sources) {
    for (const file of source.files.filter((f) => f.kind === "pdf")) {
      const ranges = units.filter(
        (u) => u.source === source.id && u.path === file.path
      );
      if (!ranges.length) {
        continue;
      }
      const pdf = await loadPdf(
        join(root, "archive/pdf-text", file.hash, "text.json")
      );
      if (
        pdf.pages.some(
          (p) =>
            p.image_count > 0 &&
            ranges.some((u) => p.number >= u.start && p.number <= u.end)
        )
      ) {
        const model = models.checker.selection;
        return `Figures and tables notice: checker ${model.provider}/${model.id} has text input only. Planned PDF chapters contain page images; this checker cannot see them and may reject outcomes supported only by figures or tables. The build may continue.`;
      }
    }
  }
}
