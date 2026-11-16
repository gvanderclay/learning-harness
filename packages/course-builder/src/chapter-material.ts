import { join } from "node:path";
import { archiveText, loadPdf } from "./archive.ts";
import type { ChapterDraft, Lesson } from "./chapter-schema.ts";
import {
  type DeliveredRange,
  type Reference,
  referenceProblems,
} from "./references.ts";
import type { Build, Plan, Unit } from "./schema.ts";

export interface Material {
  files: {
    source: string;
    path: string;
    kind: "pdf" | "text";
    positions: Map<number, string>;
    imagePages: Set<number>;
  }[];
  reads: DeliveredRange[];
  units: Unit[];
}
async function addUnit(
  root: string,
  build: Build,
  unit: Unit,
  material: Material["files"][number]
) {
  const file = build.sources
    .find((s) => s.id === unit.source)
    ?.files.find((f) => f.path === unit.path);
  if (!file) {
    throw new Error(`Missing archived file ${unit.path}.`);
  }
  const positions =
    unit.kind === "text"
      ? (await archiveText(root, file)).split("\n")
      : (
          await loadPdf(join(root, "archive/pdf-text", file.hash, "text.json"))
        ).pages.map((page, i) => {
          if (page.number !== i + 1) {
            throw new Error(`Invalid PDF page number: ${unit.path}`);
          }
          if (
            page.image_count > 0 &&
            page.number >= unit.start &&
            page.number <= unit.end
          ) {
            material.imagePages.add(page.number);
          }
          return page.markdown;
        });
  for (let n = unit.start; n <= unit.end; n += 1) {
    const text = positions[n - 1];
    if (text === undefined) {
      throw new Error(
        `Missing ${unit.kind === "pdf" ? "PDF page" : "line"} ${n}: ${unit.path}`
      );
    }
    material.positions.set(n, text);
  }
}
export async function chapterMaterial(
  root: string,
  build: Build,
  ids: string[]
): Promise<Material> {
  const units = ids.map((id) => {
    const unit = build.units.find((u) => u.id === id);
    if (!unit) {
      throw new Error(`Unknown chapter unit ${id}.`);
    }
    return unit;
  });
  const files: Material["files"] = [];
  for (const unit of units) {
    let material = files.find(
      (f) => f.source === unit.source && f.path === unit.path
    );
    if (!material) {
      material = {
        imagePages: new Set(),
        kind: unit.kind,
        path: unit.path,
        positions: new Map(),
        source: unit.source,
      };
      files.push(material);
    }
    await addUnit(root, build, unit, material);
  }
  return {
    files,
    reads: units.map(({ end, kind, path, source, start }) => ({
      end,
      kind,
      path,
      source,
      start,
    })),
    units,
  };
}
export function materialPacket(material: Material) {
  return {
    files: material.files.map((file) => ({
      kind: file.kind,
      path: file.path,
      source: file.source,
      text: [...file.positions]
        .map(([n, text]) =>
          file.kind === "pdf" ? `--- Page ${n} ---\n${text}` : `${n}|${text}`
        )
        .join("\n"),
    })),
    units: material.units,
  };
}
export function referenceSpan(
  ref: Reference
): { start: number; end: number } | undefined {
  if ("pages" in ref) {
    return ref.pages;
  }
  if ("lines" in ref) {
    return ref.lines;
  }
}
function selectedPositions(ref: Reference, material: Material) {
  const file = material.files.find(
    (f) => f.source === ref.source && f.path === ref.path
  );
  const span = referenceSpan(ref);
  return file && span
    ? [...file.positions].filter(([n]) => n >= span.start && n <= span.end)
    : [];
}
export function referenceText(ref: Reference, material: Material): string {
  return selectedPositions(ref, material)
    .map(([n, text]) =>
      "pages" in ref ? `--- Page ${n} ---\n${text}` : `${n}|${text}`
    )
    .join("\n");
}
function performanceProblems(lesson: Lesson, plan: Plan) {
  const milestone = plan.level.milestones.find(
    (m) => m.id === lesson.milestone.id
  );
  if (!milestone) {
    return ["milestone must name an approved milestone."];
  }
  const performance = lesson.goodPerformance;
  const valid = milestone.sentences.length
    ? performance && milestone.sentences[performance.sentence - 1]
    : performance === null;
  return valid
    ? []
    : [
        "goodPerformance must apply a sentence of its own milestone, or be null only when that milestone has no sentences.",
      ];
}
function labProblems(lesson: Lesson, draft: ChapterDraft, i: number) {
  const { lab } = lesson;
  if (lab.type === "none") {
    return [];
  }
  const problems: string[] = [];
  if (lab.outcomes.some((n) => n > lesson.outcomes.length)) {
    problems.push("lab names an outcome that does not exist.");
  }
  if (
    lab.continues !== null &&
    (lab.continues > i || draft.lessons[lab.continues - 1]?.lab.type !== "lab")
  ) {
    problems.push("lab continuation must name an earlier lesson with a lab.");
  }
  return problems;
}
function checkedReference(ref: Reference, build: Build, material: Material) {
  const errors = referenceProblems(
    ref,
    { ...build, reads: material.reads },
    new Set(),
    // A chapter's material is archived files only; web references are refused below.
    new Map()
  );
  if (!ref.source) {
    errors.push(
      "Web pages are not this chapter's material; approved outside pages are not fetched in this step."
    );
  }
  if (
    !(
      errors.length ||
      selectedPositions(ref, material).some(([, text]) => text.trim())
    )
  ) {
    errors.push(`Reference contains no text: ${ref.path}`);
  }
  return errors;
}
function coveredUnits(ref: Reference, material: Material) {
  const span = referenceSpan(ref);
  return material.units.filter(
    (unit) =>
      span &&
      unit.path === ref.path &&
      unit.source === ref.source &&
      span.start <= unit.end &&
      span.end >= unit.start
  );
}
function accountingProblems(
  draft: ChapterDraft,
  material: Material,
  taught: Set<string>
) {
  const problems: string[] = [];
  const omitted = new Set<string>();
  for (const item of draft.leftOut) {
    if (!material.units.some((u) => u.id === item.unit)) {
      problems.push(`Unknown left-out chapter unit ${item.unit}.`);
    }
    if (omitted.has(item.unit)) {
      problems.push(`Unit ${item.unit} is left out more than once.`);
    }
    if (taught.has(item.unit)) {
      problems.push(`Unit ${item.unit} is both referenced and left out.`);
    }
    omitted.add(item.unit);
  }
  for (const unit of material.units) {
    if (!(taught.has(unit.id) || omitted.has(unit.id))) {
      problems.push(
        `Unit ${unit.id} (${unit.title}) is neither referenced by a lesson nor left out with a reason.`
      );
    }
  }
  return problems;
}
export function chapterProblems(
  draft: ChapterDraft,
  build: Build,
  material: Material
): string[] {
  const problems: string[] = [];
  const plan = build.approvedPlan;
  if (!plan) {
    return ["An approved plan is required."];
  }
  const taught = new Set<string>();
  for (const [i, lesson] of draft.lessons.entries()) {
    const local = [
      ...performanceProblems(lesson, plan),
      ...labProblems(lesson, draft, i),
    ];
    for (const ref of lesson.references) {
      const errors = checkedReference(ref, build, material);
      local.push(...errors);
      if (!errors.length) {
        for (const unit of coveredUnits(ref, material)) {
          taught.add(unit.id);
        }
      }
    }
    problems.push(...local.map((p) => `Lesson ${i + 1}: ${p}`));
  }
  return [...problems, ...accountingProblems(draft, material, taught)];
}
