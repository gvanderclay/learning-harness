import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { SessionAccessError } from "./index.ts";

const titlePattern = /^#\s+\S/u;
const titlePrefix = /^#\s+/u;
const goalHeading = /^##\s+Goal\s*$/u;
const heading = /^#{1,2}\s/u;
const paragraphBreak = /\n\s*\n/u;

/** Only presentation metadata crosses the catalog boundary; never the spec or transcript. */
export function labIntroduction(
  spec: string,
  fallback: string
): { name: string; goal: string } {
  const lines = spec.replaceAll("\r\n", "\n").split("\n");
  const title = lines
    .find((line) => titlePattern.test(line))
    ?.replace(titlePrefix, "")
    .trim();
  const start = lines.findIndex((line) => goalHeading.test(line));
  const body = start < 0 ? [] : lines.slice(start + 1);
  const end = body.findIndex((line) => heading.test(line));
  const section = body
    .slice(0, end < 0 ? undefined : end)
    .join("\n")
    .trim();
  return {
    goal: section.split(paragraphBreak)[0] ?? "",
    name: title || fallback,
  };
}

const labNamePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const startingPointHeading = /^## Starting point\s*$/u;
const sectionHeading = /^## /u;

async function readSpec(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
}

function startingPoint(spec: string): string {
  const lines = spec.split("\n");
  const start = lines.findIndex((line) => startingPointHeading.test(line));
  if (start === -1) {
    return "";
  }
  const end = lines.findIndex(
    (line, index) => index > start && sectionHeading.test(line)
  );
  return lines
    .slice(start, end === -1 ? undefined : end)
    .join("\n")
    .trim();
}

export async function labMaterial(
  labsDirectory: string,
  lab: string
): Promise<string> {
  const spec = await readSpec(join(labsDirectory, lab, "spec.md"));
  if (spec === undefined) {
    throw new SessionAccessError("missing-lab");
  }
  const others = (await readdir(labsDirectory, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isDirectory() &&
        entry.name !== lab &&
        labNamePattern.test(entry.name)
    )
    .map((entry) => entry.name)
    .toSorted();
  const points = await Promise.all(
    others.map(async (name) => {
      const text = startingPoint(
        (await readSpec(join(labsDirectory, name, "spec.md"))) ?? ""
      );
      return text ? [`From ${name}/spec.md:\n\n${text}`] : [];
    })
  );
  const earlier = points.flat();
  return [
    `This session works on the lab ${lab}. Its spec, ${lab}/spec.md:`,
    spec.trim(),
    ...(earlier.length > 0
      ? ["Starting points that earlier labs recorded:", ...earlier]
      : ["No earlier lab has recorded a starting point."]),
  ].join("\n\n");
}
