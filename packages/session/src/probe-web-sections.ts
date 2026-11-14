import { Lexer } from "marked";

export interface WebSection {
  readonly end: number;
  readonly heading: string;
  readonly occurrence: number;
  readonly start: number;
}

/** Marked 18.1.3 Lexer.lex normalizes CRLF/lone CR. Map its raw token offsets
 * back to the immutable original, rather than normalizing saved evidence. */
export function webSections(markdown: string): readonly WebSection[] {
  let normalized = "";
  const offsets: number[] = [0];
  for (let i = 0; i < markdown.length; i += 1) {
    const char = markdown[i] ?? "";
    if (char === "\r") {
      if (markdown[i + 1] === "\n") {
        i += 1;
      }
      normalized += "\n";
    } else {
      normalized += char;
    }
    offsets.push(i + 1);
  }
  const tokens = Lexer.lex(normalized);
  const headings: {
    heading: string;
    occurrence: number;
    start: number;
    depth: number;
  }[] = [];
  const occurrences = new Map<string, number>();
  let cursor = 0;
  // Only document-level heading tokens are sections. Code/HTML, lists and quotations
  // stay inside their containing block, never become synthetic document sections.
  for (const token of tokens) {
    if (normalized.slice(cursor, cursor + token.raw.length) !== token.raw) {
      throw new Error("The markdown lexer did not preserve raw block offsets.");
    }
    if (token.type === "heading") {
      const occurrence = (occurrences.get(token.text) ?? 0) + 1;
      occurrences.set(token.text, occurrence);
      headings.push({
        depth: token.depth,
        heading: token.text,
        occurrence,
        start: offsets[cursor] ?? 0,
      });
    }
    cursor += token.raw.length;
  }
  return headings.map((heading, index) => ({
    end:
      headings.slice(index + 1).find((next) => next.depth <= heading.depth)
        ?.start ?? markdown.length,
    heading: heading.heading,
    occurrence: heading.occurrence,
    start: heading.start,
  }));
}

export function selectWebSections(
  markdown: string,
  view: "page" | "sections",
  selectors:
    | readonly { readonly heading: string; readonly occurrence?: number }[]
    | undefined
): { readonly sections: readonly WebSection[] } | { readonly error: string } {
  if (view === "page") {
    return selectors === undefined
      ? { sections: [] }
      : {
          error:
            'A page reference has no headings; use view: "sections" to select headings.',
        };
  }
  const available = webSections(markdown);
  if (!selectors?.length) {
    return {
      error:
        'view: "sections" needs at least one heading from the saved page catalog.',
    };
  }
  const sections: WebSection[] = [];
  for (const selector of selectors) {
    const matches = available.filter(
      (section) =>
        section.heading === selector.heading &&
        (selector.occurrence === undefined ||
          selector.occurrence === section.occurrence)
    );
    if (matches.length !== 1) {
      return {
        error:
          "Heading selection is missing or ambiguous. Use the catalog heading and its 1-based occurrence (data): " +
          JSON.stringify(
            available.map(({ heading, occurrence }) => ({
              heading,
              occurrence,
            }))
          ),
      };
    }
    const [match] = matches;
    if (match) {
      sections.push(match);
    }
  }
  return { sections };
}
