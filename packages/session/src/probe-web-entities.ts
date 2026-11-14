/** Only character references are equivalent: never fold case, spaces or punctuation. */
const references = /&(?:lt|gt|amp|quot|apos|nbsp|#[0-9]+|#[xX][0-9a-fA-F]+);/gu;
const named: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&apos;": "'",
  "&gt;": ">",
  "&lt;": "<",
  "&nbsp;": "\u00a0",
  "&quot;": '"',
};
function character(entity: string): string {
  const known = named[entity];
  if (known !== undefined) {
    return known;
  }
  const hex = entity[2] === "x" || entity[2] === "X";
  const point = Number.parseInt(entity.slice(hex ? 3 : 2, -1), hex ? 16 : 10);
  // Unusable references (NUL, surrogates or out-of-range values) stay literal.
  return point > 0 &&
    point <= 0x10_ff_ff &&
    !(point >= 0xd8_00 && point <= 0xdf_ff)
    ? String.fromCodePoint(point)
    : entity;
}

/** One-pass decoding plus boundaries back into the immutable raw markdown.
 * No boundary exists inside a decoded astral reference, so it cannot be half-cited. */
export function webCharacters(raw: string): {
  readonly text: string;
  readonly boundaries: readonly (number | undefined)[];
} {
  const chunks: string[] = [];
  const boundaries: (number | undefined)[] = [0];
  let cursor = 0;
  function literal(end: number) {
    chunks.push(raw.slice(cursor, end));
    while (cursor < end) {
      cursor += 1;
      boundaries.push(cursor);
    }
  }
  for (const match of raw.matchAll(references)) {
    literal(match.index);
    const value = character(match[0]);
    chunks.push(value);
    const end = match.index + match[0].length;
    if (value === match[0]) {
      while (cursor < end) {
        cursor += 1;
        boundaries.push(cursor);
      }
    } else {
      for (let unit = 0; unit < value.length; unit += 1) {
        boundaries.push(unit === value.length - 1 ? end : undefined);
      }
      cursor = end;
    }
  }
  literal(raw.length);
  return { boundaries, text: chunks.join("") };
}
