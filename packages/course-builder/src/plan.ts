import { CHAPTER_MATERIAL_TOKENS } from "./limits.ts";
import { referenceProblems as checkReference } from "./references.ts";
import type { Build, Plan, Unit } from "./schema.ts";

function scopeProblems(plan: Plan, build: Build): string[] {
  const problems: string[] = [];
  const scoped = new Set<string>();
  const sources = new Map(build.sources.map((source) => [source.id, source]));
  const units = new Map(build.units.map((unit) => [unit.id, unit]));
  for (const part of plan.scope) {
    if (!sources.has(part.source)) {
      problems.push(`Unknown scope source ${part.source}`);
    }
    for (const id of part.units) {
      if (scoped.has(id)) {
        problems.push(`Unit ${id} is in more than one scope part.`);
      }
      if (units.get(id)?.source !== part.source) {
        problems.push(
          `Unit ${id} does not belong to scope source ${part.source}.`
        );
      }
      scoped.add(id);
    }
  }
  for (const unit of build.units) {
    if (!scoped.has(unit.id)) {
      problems.push(`Unit ${unit.id} has no scope decision.`);
    }
  }
  return problems;
}
function chapterSourceProblems(title: string, material: Unit[]): string[] {
  const problems: string[] = [];
  const pdf = material.find((u) => u.kind === "pdf");
  if (
    pdf &&
    material.some(
      (u) => u.kind !== "pdf" || u.source !== pdf.source || u.path !== pdf.path
    )
  ) {
    problems.push(
      `Chapter ${title} mixes a PDF with other material. Use only units of that PDF.`
    );
  }
  if (
    pdf &&
    material.some((u, i) => u.start <= (material[i - 1]?.start ?? 0))
  ) {
    problems.push(
      `Chapter ${title} must keep PDF units in ascending page order.`
    );
  }
  if (new Set(material.map((u) => u.source)).size > 1) {
    problems.push(`Chapter ${title} must use one source only.`);
  }
  return problems;
}
function assignmentProblems(plan: Plan, build: Build): string[] {
  const problems: string[] = [];
  const units = new Map(build.units.map((unit) => [unit.id, unit]));
  const included = new Set(
    plan.scope.filter((part) => part.inScope).flatMap((part) => part.units)
  );
  const assigned = new Map<string, number>();
  const account = (id: string) => {
    if (!units.has(id)) {
      problems.push(`Unknown unit ${id}.`);
    }
    assigned.set(id, (assigned.get(id) ?? 0) + 1);
  };
  for (const chapter of plan.chapters) {
    if (!chapter.units.length) {
      problems.push(`Chapter ${chapter.title} is empty.`);
    }
    const tokens = chapter.units.reduce(
      (sum, id) => sum + (units.get(id)?.size.tokens ?? 0),
      0
    );
    if (tokens > CHAPTER_MATERIAL_TOKENS) {
      problems.push(
        `Chapter ${chapter.title} has ${tokens} material tokens; limit ${CHAPTER_MATERIAL_TOKENS}. Split it.`
      );
    }
    const material = chapter.units.flatMap((id) => units.get(id) ?? []);
    problems.push(...chapterSourceProblems(chapter.title, material));
    for (const id of chapter.units) {
      account(id);
      if (!included.has(id)) {
        problems.push(`Chapter includes out-of-scope unit ${id}.`);
      }
    }
  }
  for (const omitted of plan.leftOut) {
    account(omitted.unit);
  }
  for (const id of included) {
    if ((assigned.get(id) ?? 0) !== 1) {
      problems.push(
        `In-scope unit ${id} must occur in exactly one chapter or leftOut with a reason; found ${assigned.get(id) ?? 0}.`
      );
    }
  }
  for (const [id, count] of assigned) {
    if (count > 1) {
      problems.push(`Unit ${id} is assigned more than once.`);
    }
  }
  return problems;
}
function referenceProblems(
  plan: Plan,
  build: Build,
  opened: ReadonlySet<string>,
  pages: ReadonlyMap<string, string>
): string[] {
  return [
    ...plan.level.sentences,
    ...plan.level.differences,
    ...plan.level.milestones.flatMap((milestone) => milestone.sentences),
  ].flatMap((sentence) =>
    sentence.references.flatMap((ref) =>
      checkReference(ref, build, opened, pages)
    )
  );
}
export function planProblems(
  plan: Plan,
  build: Build,
  opened: ReadonlySet<string>,
  pages: ReadonlyMap<string, string>
): string[] {
  const problems = [
    ...scopeProblems(plan, build),
    ...assignmentProblems(plan, build),
    ...referenceProblems(plan, build, opened, pages),
  ];
  if (
    !build.sources.some(
      (source) =>
        source.id === plan.backbone.source &&
        source.files.some((entry) => entry.path === plan.backbone.path)
    )
  ) {
    problems.push("Backbone must name an archived source and file.");
  }
  const milestoneIds = plan.level.milestones.map((milestone) => milestone.id);
  if (new Set(milestoneIds).size !== milestoneIds.length) {
    problems.push("Milestone IDs must be unique.");
  }
  if (!milestoneIds.includes(plan.reaches.milestone)) {
    problems.push("reaches.milestone must name a proposed milestone.");
  }
  return problems;
}
