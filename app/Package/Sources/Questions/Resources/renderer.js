const escapeHTML = (text) =>
  text.replace(
    /[&<>"']/gu,
    (c) =>
      ({
        "'": "&#39;",
        '"': "&quot;",
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
      })[c]
  );
const math = (name, level, pattern, start) => ({
  level,
  name,
  renderer(token) {
    return window.katex.renderToString(token.text, {
      displayMode: token.display,
      maxExpand: 1000,
      maxSize: 10,
      strict: "error",
      throwOnError: false,
      trust: false,
    });
  },
  start: (source) => source.search(start),
  tokenizer(source) {
    const match = pattern.exec(source);
    if (match) {
      return {
        display: level === "block",
        raw: match[0],
        text: match.groups.math,
        type: name,
      };
    }
  },
});
// A closed fence ends with a fence line of the opening character, at least as long.
const trailingNewline = /\n$/u;
const fenceOpening = /^ {0,3}(?<fence>`{3,}|~{3,})/u;
// Match Marked 18.1.3's closing suffix (lib/marked.esm.js): spaces, not tabs.
const fenceClosing = /^ {0,3}(?<fence>`{3,}|~{3,}) *$/u;
const firstWord = /^\S*/u;
const fenceClosed = (raw) => {
  const lines = raw.replace(trailingNewline, "").split("\n");
  const open = fenceOpening.exec(lines[0])?.groups.fence;
  const close = fenceClosing.exec(lines.at(-1))?.groups.fence;
  return (
    lines.length > 1 &&
    !!open &&
    !!close &&
    close[0] === open[0] &&
    close.length >= open.length
  );
};
const isMermaid = (token) =>
  token.type === "code" &&
  token.codeBlockStyle !== "indented" &&
  firstWord.exec(token.lang ?? "")[0] === "mermaid";
// Fenced code is coloured by its explicit language only, never auto-detected
// (decisions.md §14). An unknown, missing or plain-text language, and any
// colouring failure, keep Marked's own escaped code. highlight.js escapes the
// source and emits only its own spans; the text is Marked's, newline included.
// A list or blockquote is re-rendered whole while any of its items streams
// (renderMarkdown keys only top-level tokens), so its unchanged fences are
// coloured from this small cache instead of highlighted again.
const colouredSourceLimit = 64;
const colouredSources = new Map();
const colouredCode = (token) => {
  const { hljs } = window;
  const [lang] = firstWord.exec(token.lang ?? "");
  const language = lang && hljs?.getLanguage(lang);
  if (
    !(language && token.text) ||
    token.codeBlockStyle === "indented" ||
    isMermaid(token) ||
    language === hljs.getLanguage("plaintext")
  ) {
    return false;
  }
  const source = token.text.replace(trailingNewline, "");
  const key = JSON.stringify([lang, source]);
  let value = colouredSources.get(key);
  if (value === undefined) {
    try {
      ({ value } = hljs.highlight(source, {
        ignoreIllegals: true,
        language: lang,
      }));
    } catch {
      return false;
    }
  }
  // Most recently used last; the oldest entry goes once the cache is full.
  colouredSources.delete(key);
  colouredSources.set(key, value);
  if (colouredSources.size > colouredSourceLimit) {
    colouredSources.delete(colouredSources.keys().next().value);
  }
  return `<pre><code class="language-${escapeHTML(lang)}">${value}\n</code></pre>\n`;
};
// GitHub alert markers, copied from LearnHarness components/md-blocks.tsx
// (ALERT_MARKER_RE): the prompt teaches only [!IMPORTANT], but all five render
// identically and the marker line never shows as text. Unlike upstream's
// outline, the key idea is set in type under a static label (spec §11).
const alertMarker =
  /^\[!(?<kind>note|tip|important|warning|caution)\][ \t]*(?:\n|$)/iu;
// Set only while conversation Markdown is parsed; fragments keep Mermaid as code.
let conversationMarkdown = null;
const parser = new window.marked.Marked({
  extensions: [
    math(
      "displayDollar",
      "block",
      /^\$\$(?<math>[\s\S]+?)\$\$(?:\n|$)/u,
      /\$\$/u
    ),
    math(
      "displayBracket",
      "block",
      /^\\\[(?<math>[\s\S]+?)\\\](?:\n|$)/u,
      /\\\[/u
    ),
    math(
      "inlineDollar",
      "inline",
      /^\$(?!\s)(?<math>[^\n$]*?[^\s\\])\$(?!\d)/u,
      /\$/u
    ),
    math("inlineBracket", "inline", /^\\\((?<math>[\s\S]+?)\\\)/u, /\\\(/u),
  ],
  renderer: {
    blockquote(token) {
      const [lead, ...rest] = token.tokens;
      const [first, ...inline] = lead?.type === "paragraph" ? lead.tokens : [];
      const match = first?.type === "text" ? alertMarker.exec(first.raw) : null;
      if (!match) {
        return false;
      }
      // Strip the marker from the already-lexed inline tokens, which keep the
      // document's link references; a marker alone drops its paragraph.
      const marker = match[0].length;
      const remainder = first.raw.slice(marker)
        ? [
            {
              ...first,
              raw: first.raw.slice(marker),
              text: first.text.slice(marker),
            },
            ...inline,
          ]
        : inline;
      const body = remainder.length
        ? [{ ...lead, tokens: remainder }, ...rest]
        : rest;
      const kind = match.groups.kind.toLowerCase();
      return `<div class="lesson-callout" data-alert-kind="${kind}"><div class="callout-label">Key idea</div>${this.parser.parse(body)}</div>\n`;
    },
    code(token) {
      if (!(conversationMarkdown && isMermaid(token))) {
        return colouredCode(token);
      }
      return window.lessonDiagrams.figureMarkup(
        token.text,
        conversationMarkdown.streaming && !fenceClosed(token.raw)
      );
    },
    html: ({ text }) => escapeHTML(text),
    image: ({ text }) => escapeHTML(text),
    link({ tokens }) {
      return this.parser.parseInline(tokens);
    },
  },
});
const content = document.querySelector("#content");
// Match the actual label box; extra bottom padding miscenters native radio glyphs.
window.measureLesson = () => Math.ceil(content.getBoundingClientRect().height);
let conversation = null;
let reportPending = false;
const resizeObserver = new ResizeObserver(() => {
  if (reportPending) {
    return;
  }
  reportPending = true;
  requestAnimationFrame(() => {
    reportPending = false;
    if (conversation) {
      window.webkit?.messageHandlers?.conversationHeight?.postMessage(
        window.measureConversation()
      );
    } else {
      window.webkit?.messageHandlers?.lessonHeight?.postMessage(
        window.measureLesson()
      );
    }
  });
});
resizeObserver.observe(content);

// Small, current-question fragments keep the existing renderer entry point.
// An "answer" fragment (an option the learner picks) is set in the system sans.
window.renderLesson = (text, face) => {
  const markdown = document.createElement("div");
  markdown.className =
    face === "answer" ? "lesson-markdown answer-text" : "lesson-markdown";
  markdown.innerHTML = parser.parse(text, { async: false });
  content.replaceChildren(markdown);
  return window.measureLesson();
};

let measurement = 0;
let anchorID = 0;
const anchorPrefix = `${performance.timeOrigin}:`;
const anchorIDs = new WeakMap();
const anchorGeometry = () => {
  const origin = content.getBoundingClientRect().top;
  return [
    ...content.querySelectorAll(
      "section, .lesson-label, .lesson-heading, .lesson-subheading, .lesson-plain, p, li, pre, table, blockquote, .lesson-callout, h1, h2, h3, h4, h5, h6, summary, .output-toggle"
    ),
  ].flatMap((node) => {
    const rect = node.getBoundingClientRect();
    if (rect.height <= 0) {
      return [];
    }
    let id = anchorIDs.get(node);
    if (!id) {
      anchorID += 1;
      id = `${anchorPrefix}${anchorID}`;
      anchorIDs.set(node, id);
    }
    return [{ height: rect.height, id, top: rect.top - origin }];
  });
};
// A control the learner just used that native should hold in place through the next layout.
let keepAnchor = null;
window.measureConversation = () => {
  measurement += 1;
  const anchors = anchorGeometry();
  const keep = keepAnchor ? anchorIDs.get(keepAnchor) : undefined;
  keepAnchor = null;
  return {
    anchors,
    contentApplied: conversation !== null,
    generation: conversation?.generation,
    height: Math.ceil(content.getBoundingClientRect().height),
    keep,
    measurement,
    revision: conversation?.revision,
  };
};

const svgNamespace = "http://www.w3.org/2000/svg";
const iconShapes = {
  check: [["path", { d: "M3.5 8.5 6.5 11.5 12.5 4.5" }]],
  cross: [["path", { d: "M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" }]],
  dot: [["circle", { cx: "8", cy: "8", fill: "currentColor", r: "3" }]],
  file: [["path", { d: "M9 1.5H3v13h10v-9ZM9 1.5v4h4" }]],
  fileArchive: [["path", { d: "M7 6h2M7 8h2M7 10h2M7 12h2" }]],
  fileAudio: [
    ["path", { d: "M5 12v-2a3 3 0 0 1 6 0v2M5 10h1v2H5m5-2h1v2h-1" }],
  ],
  fileCode: [["path", { d: "m6.5 8-2 2 2 2m3-4 2 2-2 2" }]],
  fileImage: [
    ["circle", { cx: "5.5", cy: "8", r: "0.75" }],
    ["path", { d: "m4.5 12 3-3 3.5 3" }],
  ],
  fileSpreadsheet: [["path", { d: "M4.5 8h7v4h-7ZM8 8v4m-3.5-2h7" }]],
  fileText: [["path", { d: "M5 8h6M5 11h6" }]],
  fileVideo: [["path", { d: "m6.5 7.5 4 2.5-4 2.5Z" }]],
  folder: [["path", { d: "M1.5 4V13h13V5H8L6 3H1.5Z" }]],
};
// Authored inert icons: one stroke weight, decorative only.
const icon = (name) => {
  const svg = document.createElementNS(svgNamespace, "svg");
  for (const [attribute, value] of Object.entries({
    "aria-hidden": "true",
    class: `lesson-icon icon-${name}`,
    fill: "none",
    focusable: "false",
    height: "1em",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "stroke-width": "2",
    viewBox: "0 0 16 16",
    width: "1em",
  })) {
    svg.setAttribute(attribute, value);
  }
  const shapes =
    name.startsWith("file") && name !== "file"
      ? [...iconShapes.file, ...iconShapes[name]]
      : iconShapes[name];
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS(svgNamespace, tag);
    for (const [attribute, value] of Object.entries(attributes)) {
      shape.setAttribute(attribute, value);
    }
    svg.append(shape);
  }
  return svg;
};
const textElement = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  element.textContent = text;
  return element;
};
// Static strings only: verdicts and option states never come from model text.
const verdicts = {
  correct: ["check", "Correct"],
  dontKnow: [null, "I don't know"],
  incorrect: ["cross", "Not correct"],
};
const optionMarks = {
  correct: "check",
  selected: "dot",
  selectedCorrect: "check",
  selectedIncorrect: "cross",
};
const optionCaptions = {
  correct: "Correct answer",
  selected: "Selected",
  selectedCorrect: "Selected",
  selectedIncorrect: "Selected",
};

// Rendered Markdown keeps one DOM run per top-level Marked token, so a growing
// reply re-creates only the tokens that changed. Diagram fences get a stable slot.
const markdownStates = new WeakMap();
const findDiagram = (entries, start) => {
  for (let index = start; index < entries.length; index += 1) {
    if (entries[index].diagram) {
      return index;
    }
  }
  return -1;
};
const findKey = (entries, start, key) => {
  for (let index = start; index < entries.length; index += 1) {
    if (entries[index].key === key) {
      return index;
    }
  }
  return -1;
};
const hasIncompleteNestedFence = (token, streaming) => {
  if (!(streaming && ["blockquote", "list"].includes(token.type))) {
    return false;
  }
  let incomplete = false;
  parser.walkTokens([token], (child) => {
    if (isMermaid(child) && !fenceClosed(child.raw)) {
      incomplete = true;
    }
  });
  return incomplete;
};
const renderMarkdown = (element, text, streaming) => {
  conversationMarkdown = { streaming };
  try {
    const tokens = parser.lexer(text);
    const links = JSON.stringify(tokens.links);
    let state = markdownStates.get(element);
    if (state?.links !== links) {
      // Reference definitions affect every token's output.
      state = { entries: [], links };
      markdownStates.set(element, state);
    }
    const previous = state.entries;
    const entries = [];
    let cursor = 0;
    for (const token of tokens) {
      if (
        streaming &&
        token.type === "code" &&
        token.codeBlockStyle !== "indented" &&
        !token.raw.includes("\n")
      ) {
        // The fence's language is not known until its opening line ends.
        continue;
      }
      if (isMermaid(token)) {
        const incomplete = streaming && !fenceClosed(token.raw);
        const found = findDiagram(previous, cursor);
        if (found >= 0) {
          cursor = found + 1;
          window.lessonDiagrams.updateSlot(
            previous[found].nodes[0],
            token.text,
            incomplete
          );
          entries.push(previous[found]);
        } else {
          entries.push({
            diagram: true,
            nodes: [window.lessonDiagrams.createSlot(token.text, incomplete)],
          });
        }
        continue;
      }
      // Raw nested containers do not change when a stream settles. Reparse
      // only those with unfinished fences so their pending records finalize;
      // completed prose and SVGs still retain their nodes.
      const key = JSON.stringify([
        token.type,
        token.raw,
        hasIncompleteNestedFence(token, streaming),
      ]);
      const found = findKey(previous, cursor, key);
      if (found >= 0) {
        cursor = found + 1;
        entries.push(previous[found]);
        continue;
      }
      const single = [token];
      single.links = tokens.links;
      const template = document.createElement("template");
      template.innerHTML = parser.parser(single);
      entries.push({ key, nodes: [...template.content.childNodes] });
    }
    state.entries = entries;
    place(
      element,
      null,
      entries.flatMap((entry) => entry.nodes)
    );
  } finally {
    conversationMarkdown = null;
  }
};

// Puts nodes after an optional fixed prefix without moving nodes already in
// place, which would disrupt selection, then removes whatever is left.
const place = (host, after, nodes) => {
  let position = after ? after.nextSibling : host.firstChild;
  for (const node of nodes) {
    if (node === position) {
      position = node.nextSibling;
    } else {
      host.insertBefore(node, position);
    }
  }
  while (position) {
    const next = position.nextSibling;
    position.remove();
    position = next;
  }
};

const disclosureShell = (block, context) => {
  const details = document.createElement("details");
  const summary = textElement("summary", null, block.text);
  // WebKit exposes a bare summary as a disclosure triangle whose accessibility press does
  // nothing; as a button, press is a click, which toggles the details for VoiceOver too.
  summary.setAttribute("role", "button");
  summary.setAttribute("aria-expanded", "false");
  details.append(summary);
  const { section } = context;
  details.addEventListener("toggle", () => {
    summary.setAttribute("aria-expanded", String(details.open));
    // Programmatic restoration is not a new user choice.
    if (
      !(details.isConnected && conversation) ||
      details.open === (details.dataset.nativeExpanded === "true")
    ) {
      return;
    }
    window.webkit?.messageHandlers?.conversationDisclosure?.postMessage({
      expanded: details.open,
      generation: conversation.generation,
      id: section.dataset.sectionId,
      revision: conversation.revision,
    });
  });
  return { after: summary, host: details, node: details };
};
const labelledShell = (className, labelClass) => (block) => {
  const node = document.createElement("div");
  node.className = className;
  const label = textElement("div", labelClass, block.text);
  node.append(label);
  return { after: label, host: node, node };
};
const responseShell = (block) => {
  const node = document.createElement("div");
  node.className = "lesson-response";
  const heading = document.createElement("div");
  heading.className = "response-heading";
  heading.append(textElement("h3", null, "Your answer"));
  const verdict = Object.hasOwn(verdicts, block.state ?? "")
    ? verdicts[block.state]
    : null;
  if (verdict) {
    const chip = document.createElement("span");
    chip.className = `answer-verdict state-${block.state}`;
    if (verdict[0]) {
      chip.append(icon(verdict[0]));
    }
    chip.append(textElement("span", null, verdict[1]));
    heading.append(chip);
  }
  node.append(heading);
  return { after: heading, host: node, node };
};
const optionShell = (block) => {
  const state = Object.hasOwn(optionCaptions, block.state ?? "")
    ? block.state
    : "neutral";
  const node = document.createElement("div");
  node.className = `lesson-option state-${state}`;
  const mark = document.createElement("span");
  mark.className = "option-mark";
  mark.setAttribute("aria-hidden", "true");
  if (optionMarks[state]) {
    mark.append(icon(optionMarks[state]));
  }
  const body = document.createElement("div");
  body.className = "option-content";
  node.append(mark, body);
  if (optionCaptions[state]) {
    node.append(textElement("span", "option-state", optionCaptions[state]));
  }
  return { after: null, host: body, node };
};
// LearnHarness 713377f: src/core/file-paths.ts 8–14, 35–87, 97–103,
// read in full. Detection/labels are copied; no filesystem access or normalization.
// Control characters are the exact upstream exclusion set.
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject multiline/control-bearing paths as upstream does.
const pathControls = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u;
// biome-ignore lint/style/useUnicodeRegex: upstream ASCII drive letters; Unicode folding also accepts K and ſ.
const pathDrive = /^[a-z]:[\\/]/i;
const pathUNC = /^\\\\[^\\/]+[\\/][^\\/]+(?:[\\/]|$)/u;
const pathBackticks = /`+/gu;
const pathNonSpace = /[^ ]/u;
const pathWindowsSeparator = /[\\/]/u;
const pathPOSIXSeparator = /\//u;
const pathWindowsTail = /[\\/]+$/u;
const pathPOSIXTail = /\/+$/u;
// biome-ignore lint/style/useUnicodeRegex: keep the same ASCII drive-root rule as upstream.
const pathDriveRoot = /^[a-z]:$/i;
function isFilePath(path) {
  if (pathControls.test(path)) {
    return false;
  }
  return (
    path.startsWith("/") ||
    path.startsWith("~/") ||
    pathDrive.test(path) ||
    pathUNC.test(path)
  );
}

function parseFilePaths(text) {
  const runs = Array.from(text.matchAll(pathBackticks), (match) => ({
    end: match.index + match[0].length,
    start: match.index,
    width: match[0].length,
  }));
  // The next same-width run lets unmatched openers remain plain text without
  // repeatedly scanning the rest of a long draft.
  const next = new Map();
  const closing = new Map();
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const { width } = runs[i];
    const match = next.get(width);
    if (match !== undefined) {
      closing.set(i, match);
    }
    next.set(width, i);
  }

  const parts = [];
  let plainStart = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const closeIndex = closing.get(i);
    if (closeIndex === undefined) {
      continue;
    }
    const open = runs[i];
    const close = runs[closeIndex];
    let path = text.slice(open.end, close.start);
    // CommonMark strips exactly one space at each edge, not all whitespace.
    if (path.startsWith(" ") && path.endsWith(" ") && pathNonSpace.test(path)) {
      path = path.slice(1, -1);
    }
    if (isFilePath(path)) {
      if (plainStart < open.start) {
        parts.push({
          end: open.start,
          kind: "text",
          start: plainStart,
          text: text.slice(plainStart, open.start),
        });
      }
      parts.push({
        end: close.end,
        kind: "path",
        path,
        start: open.start,
        text: text.slice(open.start, close.end),
      });
      plainStart = close.end;
    }
    i = closeIndex;
  }
  if (plainStart < text.length) {
    parts.push({
      end: text.length,
      kind: "text",
      start: plainStart,
      text: text.slice(plainStart),
    });
  }
  return parts;
}

function isWindowsPath(path) {
  return pathDrive.test(path) || path.startsWith("\\\\");
}

function isDirectoryReference(path) {
  return path.endsWith("/") || (isWindowsPath(path) && path.endsWith("\\"));
}

function filePathLabel(path) {
  const windows = isWindowsPath(path);
  const separator = windows ? pathWindowsSeparator : pathPOSIXSeparator;
  const trimmed = windows
    ? path.replace(pathWindowsTail, "")
    : path.replace(pathPOSIXTail, "");
  if (!trimmed || (windows && pathDriveRoot.test(trimmed)) || trimmed === "~") {
    return path;
  }
  return trimmed.split(separator).at(-1) || path;
}

// Same extension categories as components/file-path-chip.tsx 15–24.
const fileIconTypes = [
  [/^(?:png|jpe?g|gif|webp|svg|bmp|tiff?|avif|heic)$/u, "fileImage"],
  [/^(?:mp3|wav|ogg|flac|m4a|aac)$/u, "fileAudio"],
  [/^(?:mp4|mov|webm|mkv|avi)$/u, "fileVideo"],
  [/^(?:zip|gz|tar|bz2|xz|7z|rar)$/u, "fileArchive"],
  [/^(?:csv|tsv|xlsx?|ods)$/u, "fileSpreadsheet"],
  [
    /^(?:js|jsx|ts|tsx|py|rb|rs|go|c|cpp|h|java|json|html|css|sh|yaml|yml)$/u,
    "fileCode",
  ],
  [/^(?:pdf|txt|md|mdx|rtf|docx?|odt|tex|epub)$/u, "fileText"],
];
const fileIcon = (label) => {
  const extension = label.split(".").at(-1)?.toLowerCase() ?? "";
  for (const [pattern, name] of fileIconTypes) {
    if (pattern.test(extension)) {
      return name;
    }
  }
  return "file";
};
// FilePathChip/PathText, components/file-path-chip.tsx 35–63: inert span,
// basename and decorative icon, full path in title/accessible label. Use DOM text
// nodes like React does, so ordinary learner text and path labels stay literal.
const filePathChip = (path) => {
  const chip = document.createElement("span");
  chip.className = "file-path-chip";
  chip.setAttribute("role", "img");
  chip.setAttribute("aria-label", path);
  chip.title = path;
  const label = filePathLabel(path);
  chip.append(icon(isDirectoryReference(path) ? "folder" : fileIcon(label)));
  chip.append(textElement("span", "file-path-label", label));
  return chip;
};
const plainShell = (block) => {
  const node = document.createElement("div");
  node.className = "lesson-plain";
  node.append(
    ...parseFilePaths(block.text).map((part) =>
      part.kind === "path"
        ? filePathChip(part.path)
        : document.createTextNode(part.text)
    )
  );
  return { after: null, host: null, node };
};

const leafShell = (block) => {
  const tag = { heading: "h2", subheading: "h3" }[block.kind] ?? "div";
  const node = textElement(tag, `lesson-${block.kind}`, block.text);
  return { after: null, host: null, node };
};
// Tool output: plain text capped at a fixed height. The reader forwards every vertical wheel
// gesture to the native scroll view (ScrollForwardingWebView), so an inner scrolling box
// could never be scrolled; a per-step Show all appears only when the text is cut off.
const outputChecks = new WeakMap();
// Overflow is known only once laid out: re-check when an enclosing disclosure opens (toggle
// does not bubble, so capture it) and when the box resizes, e.g. at another window width.
document.addEventListener(
  "toggle",
  (event) => {
    for (const step of event.target.querySelectorAll(".lesson-output-step")) {
      outputChecks.get(step)?.();
    }
  },
  true
);
// The step's label is a child block, so a single read's output keeps its node, and the
// learner's Show all, when a second read joins the group and labels appear.
const outputShell = (block) => {
  const node = document.createElement("div");
  node.className = "lesson-output-step";
  const head = document.createElement("div");
  head.className = "lesson-output-head";
  const pre = textElement("pre", "lesson-output", block.text);
  const toggle = textElement("button", "output-toggle", "Show all");
  toggle.type = "button";
  toggle.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
  toggle.addEventListener("click", () => {
    const expanded = node.classList.toggle("expanded");
    toggle.textContent = expanded ? "Show less" : "Show all";
    toggle.setAttribute("aria-expanded", String(expanded));
    // Collapsing from below would otherwise leave the reader far past this step.
    // Expanding keeps native's default: the output's first lines stay put.
    if (!expanded) {
      keepAnchor = toggle;
    }
  });
  const check = () => {
    if (!node.classList.contains("expanded") && pre.clientHeight > 0) {
      const clipped = pre.scrollHeight > pre.clientHeight + 1;
      node.classList.toggle("clipped", clipped);
      toggle.hidden = !clipped;
    }
  };
  outputChecks.set(node, check);
  new ResizeObserver(check).observe(pre);
  node.append(head, pre, toggle);
  return { after: null, host: head, node };
};
// Generated figures stay in an SVG image document, never the app DOM (LearnHarness
// a636647 components/artifacts/svg-image.tsx). Independently reject active/resource
// markup here even if a malformed saved record bypassed backend admission.
const staticSvgTags = new Set(
  "svg g defs title desc path rect circle ellipse line polyline polygon text tspan marker clipPath linearGradient radialGradient stop".split(
    " "
  )
);
const staticSvgAttrs = new Set(
  "xmlns width height viewBox id x y x1 x2 y1 y2 cx cy r rx ry d points fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset opacity transform font-family font-size font-weight font-style text-anchor dominant-baseline alignment-baseline dx dy rotate textLength lengthAdjust marker-start marker-mid marker-end markerWidth markerHeight refX refY orient markerUnits clip-path clipPathUnits gradientUnits gradientTransform offset stop-color stop-opacity spreadMethod fx fy fr vector-effect paint-order".split(
    " "
  )
);
const staticSvgPaint = new Set([
  "fill",
  "stroke",
  "marker-start",
  "marker-mid",
  "marker-end",
  "clip-path",
]);
const figureAttributeEntity = /<[^<>]*&/u;
const figureAttributeValue = /[<>&\\]/u;
const figureUrl = /url\s*\(/iu;
const figureLocalUrl = /^url\(#[A-Za-z][\w.-]*\)$/u;
const figureNumber = /^\d+(?:\.\d+)?$/u;
const figureSeparators = /[\s,]+/u;
const checkFigureElement = (element, root) => {
  if (
    !staticSvgTags.has(element.tagName) ||
    element.namespaceURI !== "http://www.w3.org/2000/svg" ||
    (element !== root && element.localName === "svg")
  ) {
    throw new Error("Unsupported figure element");
  }
  for (const child of element.childNodes) {
    if (child.nodeType !== 1 && child.nodeType !== 3) {
      throw new Error("Unsupported figure content");
    }
  }
  for (const attribute of element.attributes) {
    const { name, value } = attribute;
    if (
      !staticSvgAttrs.has(name) ||
      figureAttributeValue.test(value) ||
      (name === "xmlns" &&
        (element !== root || value !== "http://www.w3.org/2000/svg")) ||
      (figureUrl.test(value) &&
        !(staticSvgPaint.has(name) && figureLocalUrl.test(value)))
    ) {
      throw new Error("Unsupported figure attribute");
    }
  }
};
const checkFigureDimensions = (root) => {
  const dimension = (name) =>
    figureNumber.test(root.getAttribute(name) ?? "")
      ? Number(root.getAttribute(name))
      : Number.NaN;
  const width = dimension("width"),
    height = dimension("height");
  const box = (root.getAttribute("viewBox") ?? "")
    .trim()
    .split(figureSeparators)
    .map(Number);
  if (!(width >= 1 && width <= 1600 && height >= 1 && height <= 1600)) {
    throw new Error("Unsupported figure dimensions");
  }
  if (
    !(
      box.length === 4 &&
      box.every(Number.isFinite) &&
      box[2] === width &&
      box[3] === height
    )
  ) {
    throw new Error("Unsupported figure viewBox");
  }
};
const figureSource = (source) => {
  if (
    new TextEncoder().encode(source).length > 131_072 ||
    figureAttributeEntity.test(source)
  ) {
    throw new Error("Unsupported figure source");
  }
  const doc = new DOMParser().parseFromString(source, "image/svg+xml");
  if (
    doc.querySelector("parsererror") ||
    doc.doctype ||
    [...doc.childNodes].some(
      (node) => node.nodeType !== 1 && node.nodeType !== 3
    )
  ) {
    throw new Error("Malformed figure");
  }
  const root = doc.documentElement;
  const elements = [root, ...root.querySelectorAll("*")];
  if (root.localName !== "svg" || elements.length > 2048) {
    throw new Error("Unsupported figure");
  }
  for (const element of elements) {
    checkFigureElement(element, root);
  }
  checkFigureDimensions(root);
  return new XMLSerializer().serializeToString(root);
};
const figureShell = (block) => {
  const node = document.createElement("div");
  node.className = "lesson-figure";
  try {
    const source = figureSource(block.text);
    const image = document.createElement("img");
    image.alt = "Figure";
    image.draggable = false;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    image.addEventListener("error", () => {
      node.textContent = "Figure could not be displayed.";
    });
    node.append(image);
  } catch {
    node.textContent = "Figure could not be displayed.";
  }
  return { after: null, host: null, node };
};
const shells = {
  disclosure: disclosureShell,
  figure: figureShell,
  markdown: () => {
    const node = document.createElement("div");
    node.className = "lesson-markdown";
    return { after: null, host: null, node };
  },
  option: optionShell,
  output: outputShell,
  plain: plainShell,
  response: responseShell,
  review: labelledShell("lesson-review", "review-kind"),
  reviewLater: (block) => {
    const node = textElement("button", "output-toggle", "Review later");
    node.type = "button";
    node.addEventListener("click", () => {
      window.webkit?.messageHandlers?.reviewLater?.postMessage({
        generation: conversation.generation,
        id: block.text,
        revision: conversation.revision,
      });
    });
    return { after: null, host: null, node };
  },
  thinking: labelledShell("lesson-thinking", "thinking-label"),
};

// Blocks are matched by position. A block whose own shell (kind, text, state)
// is unchanged keeps its element; only changed descendants are rebuilt.
const blockStates = new WeakMap();
const childBlocks = new WeakMap();
const updateBlock = (node, block, context) => {
  const signature = JSON.stringify([block, context.streaming]);
  let state = node && blockStates.get(node);
  if (state?.signature === signature) {
    return node;
  }
  const shell = JSON.stringify([block.kind, block.text, block.state ?? null]);
  const markdown = block.kind === "markdown";
  if (!state || (state.shell !== shell && !(markdown && state.markdown))) {
    state = {
      ...(Object.hasOwn(shells, block.kind) ? shells[block.kind] : leafShell)(
        block,
        context
      ),
      markdown,
      shell,
    };
    blockStates.set(state.node, state);
  }
  state.signature = signature;
  if (markdown) {
    state.node.classList.toggle("answer-text", block.face === "answer");
    renderMarkdown(state.node, block.text, context.streaming);
  } else if (state.host) {
    renderBlocks(state.host, state.after, block.children ?? [], context);
  }
  return state.node;
};
const renderBlocks = (host, after, blocks, context) => {
  const previous = childBlocks.get(host) ?? [];
  const nodes = blocks.map((block, index) =>
    updateBlock(previous[index], block, context)
  );
  childBlocks.set(host, nodes);
  place(host, after, nodes);
};

// Opacity only: a transform would shift the anchor tops measureConversation reports
// while the follow policy reads them. A section is marked only while motion is allowed
// and the page is visible, and every mark ends: at the fade's end, when the preference
// or visibility changes, or after a fallback longer than the fade (a suspended timeline
// must not leave a section invisible). A stale mark would replay an arrival on text
// already read once motion returned. lesson.css also gates the animation itself.
// The fallback counts from when the section is on the page, after the render that
// placed it returns, and again from the animation's actual start, so a slow render or a late
// first frame cannot end the mark mid-fade.
const enterFallback = 400;
const enteringNodes = new Map();
const settle = (node) => {
  node.classList.remove("entering");
  clearTimeout(enteringNodes.get(node));
  enteringNodes.delete(node);
};
const settleAll = () => {
  for (const node of [...enteringNodes.keys()]) {
    settle(node);
  }
};
const startFallback = (node) => {
  if (!enteringNodes.has(node)) {
    return;
  }
  clearTimeout(enteringNodes.get(node));
  enteringNodes.set(
    node,
    setTimeout(() => settle(node), enterFallback)
  );
};
document.addEventListener("visibilitychange", settleAll);
// Looked up on first use, after the page has loaded, and kept for its change events.
let motionQuery = null;
const motionAllowed = () => {
  if (!motionQuery) {
    motionQuery = window.matchMedia("(prefers-reduced-motion: no-preference)");
    motionQuery.addEventListener("change", settleAll);
  }
  return motionQuery.matches && document.visibilityState === "visible";
};
const enter = (node) => {
  if (!motionAllowed()) {
    return;
  }
  node.classList.add("entering");
  enteringNodes.set(node, undefined);
  // A microtask runs only once the synchronous render that placed the node has returned.
  queueMicrotask(() => startFallback(node));
  const done = () => settle(node);
  node.addEventListener("animationstart", () => startFallback(node), {
    once: true,
  });
  node.addEventListener("animationend", done, { once: true });
  node.addEventListener("animationcancel", done, { once: true });
};
// Section IDs are data, never interpolated into HTML or selector strings.
const sectionNodes = new Map();
const sectionSources = new WeakMap();
const sectionNode = (id, appending) => {
  let node = sectionNodes.get(id);
  if (!node) {
    node = document.createElement("section");
    node.dataset.sectionId = id;
    sectionNodes.set(id, node);
    if (appending) {
      enter(node);
    }
  }
  return node;
};
window.renderConversation = (sections, generation, revision) => {
  if (
    conversation?.generation === generation &&
    revision < conversation.revision
  ) {
    return;
  }
  if (conversation?.generation !== generation) {
    content.replaceChildren();
    sectionNodes.clear();
  }
  conversation = { generation, revision };
  content.classList.add("conversation");
  // Only a section appended to a page already showing this conversation fades in
  // (DESIGN.md "Motion"): saved history arriving at once, a reopened session (a new
  // generation) and content that replaces a removed section appear without motion.
  const ids = new Set(sections.map((section) => section.id));
  const appending =
    sectionNodes.size > 0 &&
    [...sectionNodes.keys()].every((id) => ids.has(id));
  const keep = new Set();
  let position = content.firstElementChild;
  for (const section of sections) {
    keep.add(section.id);
    const node = sectionNode(section.id, appending);
    // An unclosed diagram fence is still being written only while streaming.
    // Native marks the in-flight reply (saved:<message>) with streaming: true;
    // finalizing changes only that flag, so completed nodes are reused. The
    // "progress" ID is an isolated fallback for snapshots without the flag.
    const streaming = section.streaming === true || section.id === "progress";
    const source = JSON.stringify([section.blocks, streaming]);
    if (sectionSources.get(node) !== source) {
      renderBlocks(node, null, section.blocks, { section: node, streaming });
      sectionSources.set(node, source);
    }
    for (const details of node.querySelectorAll("details")) {
      const expanded = String(section.expanded);
      // An unrelated snapshot can still carry the old native state while a
      // user's toggle is travelling across the bridge. Do not overwrite it.
      if (details.dataset.nativeExpanded !== expanded) {
        details.dataset.nativeExpanded = expanded;
        details.open = section.expanded;
      }
    }
    // Don't move unchanged nodes: that can disrupt selection.
    if (node !== position) {
      content.insertBefore(node, position);
    }
    position = node.nextElementSibling;
  }
  for (const [id, node] of sectionNodes) {
    if (!keep.has(id)) {
      node.remove();
      sectionNodes.delete(id);
    }
  }
  window.renderConversationDiagrams();
};
