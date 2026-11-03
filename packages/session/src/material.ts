import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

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

/** The prober's only view of the course until read tools exist (spec §11): this lab's spec and the
 * starting points other labs have recorded, read once when the session is created. */
export async function labMaterial(
  labsDirectory: string,
  lab: string
): Promise<string> {
  const spec = await readSpec(join(labsDirectory, lab, "spec.md"));
  if (spec === undefined) {
    throw new Error(`Lab ${lab} has no spec.md.`);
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
