function parseJSON(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function prepareQuestionArguments(args: unknown): unknown {
  if (typeof args !== "object" || args === null || Array.isArray(args)) {
    return args;
  }
  if ("options" in args && typeof args.options === "string") {
    const parsed = parseJSON(args.options);
    if (Array.isArray(parsed)) {
      return { ...args, options: parsed };
    }
  }
  return args;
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
