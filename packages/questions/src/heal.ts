function parseJSON(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

const fenceTail = /^[\t ]*(?:\r?\n|$)/u;
const lowercase = /[a-z]/u;
const mathDelimiters = [
  ["$$", "$$"],
  ["$", "$"],
  ["\\(", "\\)"],
  ["\\[", "\\]"],
] as const;
interface Fence {
  marker: string;
  width: number;
}

function runEnd(text: string, start: number, marker: string): number {
  let end = start;
  while (text[end] === marker) {
    end += marker.length;
  }
  return end;
}

function delimiterEnd(
  text: string,
  start: number,
  delimiter: string
): number | undefined {
  for (let index = start; index < text.length; index += 1) {
    if (text.startsWith(delimiter, index)) {
      return index + delimiter.length;
    }
    if (text[index] === "\\") {
      index += 1;
    }
  }
  return undefined;
}

function codeEnd(text: string, index: number): number | undefined {
  if (text[index] !== "`") {
    return undefined;
  }
  const end = runEnd(text, index, "`");
  const delimiter = text.slice(index, end);
  let closing = text.indexOf(delimiter, end);
  while (
    closing !== -1 &&
    (text[closing - 1] === "`" || text[closing + delimiter.length] === "`")
  ) {
    closing = text.indexOf(delimiter, closing + delimiter.length);
  }
  // An unmatched backtick run is ordinary Markdown, not a code span.
  return closing === -1 ? end : closing + delimiter.length;
}

function mathEnd(text: string, index: number): number | undefined {
  const pair = mathDelimiters.find(([opening]) =>
    text.startsWith(opening, index)
  );
  return pair ? delimiterEnd(text, index + pair[0].length, pair[1]) : undefined;
}

function fenceBoundary(
  text: string,
  index: number,
  indent: number | undefined,
  fence: Fence | undefined
) {
  const marker = text[index] ?? "";
  if (
    indent === undefined ||
    indent > 3 ||
    (marker !== "`" && marker !== "~")
  ) {
    return;
  }
  const end = runEnd(text, index, marker);
  const width = end - index;
  if (width < 3) {
    return;
  }
  if (!fence) {
    return { end, fence: { marker, width } as Fence | undefined };
  }
  const closes =
    marker === fence.marker &&
    width >= fence.width &&
    fenceTail.test(text.slice(end));
  return { end, fence: closes ? undefined : fence };
}

function indentAfter(
  chunk: string,
  indent: number | undefined
): number | undefined {
  let next = indent;
  for (const character of chunk) {
    if (character === "\n") {
      next = 0;
    } else if (character === " " && next !== undefined) {
      next += 1;
    } else {
      next = undefined;
    }
  }
  return next;
}

function newlineEnd(text: string, index: number): number | undefined {
  if (!text.startsWith("\\n", index)) {
    return undefined;
  }
  let end = index + 2;
  while (text.startsWith("\\n", end)) {
    end += 2;
  }
  // A run is a paragraph break. A single \n before lowercase ASCII is ambiguous
  // with LaTeX (\neq, \nabla, \nu, \not); leave those command-shaped strings alone.
  return end > index + 2 || !lowercase.test(text[end] ?? "") ? end : undefined;
}

/**
 * Owner-approved DeepSeek repair (spec §11): upstream's shape-only argument heal
 * has no prose repair. Scan code/math boundaries, not arbitrary string escapes.
 */
export function repairQuestionNewlines(text: string): string {
  let output = "";
  let index = 0;
  let indent: number | undefined = 0;
  let fence: Fence | undefined;
  const append = (chunk: string, end: number) => {
    output += chunk;
    indent = indentAfter(chunk, indent);
    index = end;
  };
  while (index < text.length) {
    const boundary = fenceBoundary(text, index, indent, fence);
    if (boundary) {
      ({ fence } = boundary);
      append(text.slice(index, boundary.end), boundary.end);
      continue;
    }
    const escapedEnd =
      text[index] === "\\" ? Math.min(index + 2, text.length) : index + 1;
    if (fence) {
      append(text[index] ?? "", index + 1);
      continue;
    }
    const protectedEnd = codeEnd(text, index) ?? mathEnd(text, index);
    if (protectedEnd !== undefined) {
      append(text.slice(index, protectedEnd), protectedEnd);
      continue;
    }
    const newline = newlineEnd(text, index);
    if (newline !== undefined) {
      append("\n".repeat((newline - index) / 2), newline);
      continue;
    }
    // Preserve escaped delimiters/backslashes and every other escape (including \t).
    append(text.slice(index, escapedEnd), escapedEnd);
  }
  return output;
}

function repairTextFields(
  args: Record<string, unknown>,
  fields: readonly string[]
): Record<string, unknown> {
  let healed = args;
  for (const field of fields) {
    const raw = args[field];
    if (typeof raw !== "string") {
      continue;
    }
    const repaired = repairQuestionNewlines(raw);
    if (repaired !== raw) {
      healed = { ...healed, [field]: repaired };
    }
  }
  return healed;
}

export function prepareQuestionArguments(
  args: unknown,
  preserveEscapedNewlines = false
): unknown {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return args;
  }
  let healed = args as Record<string, unknown>;
  if (typeof healed.options === "string") {
    const parsed = parseJSON(healed.options);
    if (Array.isArray(parsed)) {
      healed = { ...healed, options: parsed };
    }
  }
  if (preserveEscapedNewlines) {
    return healed;
  }
  healed = repairTextFields(healed, [
    "question",
    "details",
    "explanation",
    ...(Array.isArray(healed.options) ? [] : ["correctAnswer"]),
  ]);
  if (Array.isArray(healed.options)) {
    const options = healed.options.map((option: unknown) => {
      if (
        typeof option !== "object" ||
        option === null ||
        Array.isArray(option)
      ) {
        return option;
      }
      const raw = option as Record<string, unknown>;
      const repaired = repairTextFields(raw, ["label", "description"]);
      // The implicit label-as-value is still an answer key, not displayed prose.
      // Keep it stable so repairing a label never invalidates correctAnswer.
      if (
        repaired !== raw &&
        typeof raw.label === "string" &&
        (raw.value === undefined ||
          (typeof raw.value === "string" && !raw.value.trim()))
      ) {
        return { ...repaired, value: raw.label.trim() };
      }
      return repaired;
    });
    if (
      options.some(
        (option, index) => option !== (healed.options as unknown[])[index]
      )
    ) {
      healed = { ...healed, options };
    }
  }
  return healed;
}

interface PropertySchema {
  anyOf?: PropertySchema[];
  const?: unknown;
  type?: string;
}

function literalsOf(prop: PropertySchema): unknown[] {
  if (prop.anyOf) {
    return prop.anyOf.flatMap(literalsOf);
  }
  return "const" in prop ? [prop.const] : [];
}

function acceptsNull(prop: PropertySchema): boolean {
  return (
    prop.type === "null" ||
    (prop.anyOf ?? []).some((member) => member.type === "null")
  );
}

function healProperty(raw: string, prop: PropertySchema): unknown {
  const parsed = parseJSON(raw);
  let fixed: unknown;
  const literals = literalsOf(prop);
  if (literals.length > 0) {
    if (literals.includes(raw)) {
      return undefined;
    }
    if (literals.includes(parsed)) {
      fixed = parsed;
    }
  }
  if (fixed === undefined && acceptsNull(prop) && parsed === null) {
    fixed = null;
  }
  if (
    fixed === undefined &&
    prop.type === "boolean" &&
    typeof parsed === "boolean"
  ) {
    fixed = parsed;
  }
  if (
    fixed === undefined &&
    (prop.type === "number" || prop.type === "integer") &&
    typeof parsed === "number"
  ) {
    fixed = parsed;
  }
  if (fixed === undefined && prop.type === "array" && Array.isArray(parsed)) {
    fixed = parsed;
  }

  return fixed;
}

export function healEncodedArguments(
  args: unknown,
  schema: { properties?: Record<string, PropertySchema> }
): unknown {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return args;
  }
  if (!schema.properties) {
    return args;
  }
  let healed: Record<string, unknown> | undefined;
  for (const [key, prop] of Object.entries(schema.properties)) {
    const raw: unknown = Reflect.get(args, key);
    if (typeof raw !== "string") {
      continue;
    }
    const fixed = healProperty(raw, prop);
    if (fixed !== undefined) {
      healed ??= { ...args };
      healed[key] = fixed;
    }
  }
  return healed ?? args;
}

const leadingDebris = /^[\s:."'\x60]+/u;
const trailingDebris = /[\s:."'\x60]+$/u;

export function stripModelValueDebris(value: string): string {
  return value.replace(leadingDebris, "").replace(trailingDebris, "");
}

export function coerceCorrectAnswer(
  correctAnswer: string | string[],
  optionValues: readonly string[]
): string[] {
  const clean = (value: string): string => {
    const trimmed = value.trim();
    return optionValues.includes(trimmed)
      ? trimmed
      : stripModelValueDebris(value);
  };
  if (Array.isArray(correctAnswer)) {
    return correctAnswer.map(clean);
  }
  const trimmed = correctAnswer.trim();
  if (optionValues.includes(trimmed)) {
    return [trimmed];
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    const parsed = parseJSON(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((value) => clean(String(value)));
    }
  }
  return [clean(correctAnswer)];
}
