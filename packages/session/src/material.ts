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
