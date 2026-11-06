import { readFile } from "node:fs/promises";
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

export async function labMaterial(
  labsDirectory: string,
  lab: string
): Promise<string> {
  const spec = await readSpec(join(labsDirectory, lab, "spec.md"));
  if (spec === undefined) {
    throw new SessionAccessError("missing-lab");
  }
  return [
    `This session works on the lab ${lab}. Its spec, ${lab}/spec.md:`,
    spec.trim(),
  ].join("\n\n");
}
