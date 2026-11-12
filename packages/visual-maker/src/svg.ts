import { providerSafePng } from "@learning-harness/sources";

const tags = new Set(
  "svg g defs title desc path rect circle ellipse line polyline polygon text tspan marker clipPath linearGradient radialGradient stop".split(
    " "
  )
);
const attrs = new Set(
  "xmlns width height viewBox id x y x1 x2 y1 y2 cx cy r rx ry d points fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset opacity transform font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline dx dy rotate textLength lengthAdjust marker-start marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits clip-path clipPathUnits gradientUnits gradientTransform offset stop-color stop-opacity spreadMethod fx fy fr vector-effect paint-order".split(
    " "
  )
);
const paint = new Set([
  "fill",
  "stroke",
  "marker-start",
  "marker-mid",
  "marker-end",
  "clip-path",
]);
const entity = /&(?!(?:amp|lt|gt|quot|apos);)/u;
const attr =
  /\s+(?<key>[A-Za-z][A-Za-z0-9-]*)\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)')/guy;
const token =
  /<\/(?<close>[A-Za-z][A-Za-z0-9]*)\s*>|<(?<open>[A-Za-z][A-Za-z0-9]*)(?<attrs>[^<>]*?)(?<self>\/?)>|(?<text>[^<]+)/guy;
const invalidValue = /[<>&\\]/u;
const url = /url\s*\(/iu;
const localUrl = /^url\(#[A-Za-z][\w.-]*\)$/u;
const number = /^\d+(?:\.\d+)?$/u;
const separators = /[\s,]+/u;

function attributeCheck(key: string, value: string, name: string): void {
  if (!attrs.has(key) || invalidValue.test(value)) {
    throw new Error("Unsupported SVG attribute");
  }
  if (
    key === "xmlns" &&
    (name !== "svg" || value !== "http://www.w3.org/2000/svg")
  ) {
    throw new Error("Unsupported SVG namespace");
  }
  if (url.test(value) && !(paint.has(key) && localUrl.test(value))) {
    throw new Error("External SVG resource");
  }
}
function attributes(
  source: string,
  name: string
): Record<string, string | undefined> {
  const fields: Record<string, string | undefined> = {};
  let end = 0;
  attr.lastIndex = 0;
  for (let a = attr.exec(source); a; a = attr.exec(source)) {
    if (a.index !== end) {
      throw new Error("Malformed SVG attribute");
    }
    end = attr.lastIndex;
    const key = a.groups?.key ?? "";
    const value = a.groups?.double ?? a.groups?.single ?? "";
    if (Object.hasOwn(fields, key)) {
      throw new Error("Duplicate SVG attribute");
    }
    attributeCheck(key, value, name);
    fields[key] = value;
  }
  if (source.slice(end).trim()) {
    throw new Error("Malformed SVG attributes");
  }
  return fields;
}
function dimensions(root: Record<string, string | undefined>) {
  const dimension = (value: string | undefined) =>
    value && number.test(value) ? Number(value) : Number.NaN;
  const width = dimension(root.width),
    height = dimension(root.height);
  const box = root.viewBox?.trim().split(separators).map(Number);
  if (!(width >= 1 && width <= 1600 && height >= 1 && height <= 1600)) {
    throw new Error("SVG needs 1–1600 pixel dimensions");
  }
  if (
    !(
      box?.length === 4 &&
      box.every(Number.isFinite) &&
      box[2] === width &&
      box[3] === height
    )
  ) {
    throw new Error("SVG needs matching viewBox");
  }
}
class SvgDocument {
  readonly stack: string[] = [];
  root: Record<string, string | undefined> | undefined;
  count = 0;
  accept(groups: Record<string, string | undefined>): void {
    const { close, open, text } = groups;
    if (close) {
      if (this.stack.pop() !== close) {
        throw new Error("Mismatched SVG tags");
      }
    } else if (open) {
      this.open(open, groups.attrs ?? "", !!groups.self);
    } else if (
      text &&
      ((!this.stack.length && text.trim()) ||
        entity.test(text) ||
        text.includes("]]>"))
    ) {
      throw new Error("Unsupported SVG text");
    }
  }
  open(name: string, source: string, self: boolean): void {
    this.count += 1;
    if (!tags.has(name) || this.count > 2048 || this.stack.length > 32) {
      throw new Error("Unsupported SVG element or complexity");
    }
    if (!this.stack.length && (this.root || name !== "svg")) {
      throw new Error("Expected one SVG root");
    }
    if (this.stack.length && name === "svg") {
      throw new Error("Nested SVG is unsupported");
    }
    const fields = attributes(source, name);
    if (!this.stack.length) {
      this.root = fields;
    }
    if (!self) {
      this.stack.push(name);
    }
  }
}
/** Reject rather than alter unsupported SVG: the exact accepted bytes are rendered,
 * inspected, saved and delivered. No resource-capable elements or CSS. */
export function sanitizeSvg(input: string): string {
  const svg = input.trim();
  if (Buffer.byteLength(svg) > 131_072) {
    throw new Error("SVG exceeds 128 KiB");
  }
  const doc = new SvgDocument();
  let position = 0;
  token.lastIndex = 0;
  for (let m = token.exec(svg); m; m = token.exec(svg)) {
    if (m.index !== position) {
      throw new Error("Malformed SVG");
    }
    position = token.lastIndex;
    doc.accept(m.groups ?? {});
  }
  if (
    position !== svg.length ||
    doc.stack.length ||
    doc.root?.xmlns !== "http://www.w3.org/2000/svg"
  ) {
    throw new Error("Incomplete SVG document");
  }
  dimensions(doc.root);
  return svg;
}
/** LearnHarness a636647 headless.ts:489–501: static resvg rasterization only.
 * Canvas SVG decoding omitted marker arrowheads in the scratch raster/pixel regression;
 * use upstream’s renderer so the maker can inspect those shapes before delivery. */
export async function renderSvg(source: string): Promise<Buffer> {
  const svg = sanitizeSvg(source);
  const { Resvg } = await import("@resvg/resvg-js");
  const rendered = new Resvg(svg, {
    background: "#ffffff",
    fitTo: { mode: "original" },
    font: { loadSystemFonts: true },
  }).render();
  return providerSafePng(rendered.asPng());
}
