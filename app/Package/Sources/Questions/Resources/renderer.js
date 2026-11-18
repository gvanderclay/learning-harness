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
      window.reportConversationHeight();
    } else {
      window.webkit?.messageHandlers?.lessonHeight?.postMessage(
        window.measureLesson()
      );
    }
  });
});
resizeObserver.observe(content);

// Only native answer fragments opt into the row surface. A paint-only update keeps
// the rich-text DOM and measured height intact during hover and selection.
window.setLessonSurface = (surface) => {
  document.documentElement.style.backgroundColor = content.querySelector(
    ".answer-text"
  )
    ? surface
    : "";
};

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
  fitProcessLabels();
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

// ResizeObserver/diagram reports keep complete anchor information, even at equal
// height. Reveal commits add a height-only signal; avoid posting the same geometry
// twice while both run. Every report still has the renderer's current revision and
// monotonically increasing measurement serial, validated by ConversationCoordinator.
let reportedHeight = null;
window.reportConversationHeight = (heightOnly = false) => {
  const height = Math.ceil(content.getBoundingClientRect().height);
  if (
    heightOnly &&
    reportedHeight?.generation === conversation?.generation &&
    reportedHeight.height === height
  ) {
    return;
  }
  const layout = window.measureConversation();
  reportedHeight = { generation: layout.generation, height: layout.height };
  window.webkit?.messageHandlers?.conversationHeight?.postMessage(layout);
};

const svgNamespace = "http://www.w3.org/2000/svg";
const iconShapes = {
  bookmark: [["path", { d: "M3 2h10v12l-5-3-5 3Z" }]],
  check: [["path", { d: "M3.5 8.5 6.5 11.5 12.5 4.5" }]],
  chevron: [["path", { d: "m6 3 5 5-5 5" }]],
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
const renderMarkdownNow = (element, text, streaming) => {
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

// Paseo cc16ac6 packages/app/src/agent-stream/text-reveal.ts:19–63,73–167,174–239.
// Only appended growth is paced. First sight/history and completion render whole;
// a replacement is not an append. Counters are UTF-16 positions; painted boundaries
// use Intl.Segmenter so a frame never splits a grapheme. Native remains the sole
// scroll owner: height-changing frames report geometry; ResizeObserver also tracks reflow.
const revealInterval = 1000 / 60;
const revealSegmenter =
  typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;
const revealStates = new WeakMap();
const revealing = new Map();
let revealFrame = null;
let revealAt = null;
const revealStep = (backlog, elapsed) =>
  backlog <= 0 || elapsed <= 0
    ? 0
    : Math.min(
        backlog,
        Math.max(1, Math.ceil((backlog * Math.min(elapsed, 250)) / 150))
      );
const trimStreamingTail = (text) => {
  if (!text) {
    return text;
  }
  const last = text.charCodeAt(text.length - 1);
  if ((last >= 0xd8_00 && last <= 0xdb_ff) || last === 0x20_0d) {
    return text.slice(0, -1);
  }
  let indicators = 0;
  for (let cursor = text.length; cursor >= 2; cursor -= 2) {
    const point = text.codePointAt(cursor - 2);
    if (point < 0x1_f1_e6 || point > 0x1_f1_ff) {
      break;
    }
    indicators += 1;
  }
  return indicators % 2 ? text.slice(0, -2) : text;
};
const visibleReveal = (state) => {
  if (state.revealed >= state.target.length) {
    return state.streaming ? trimStreamingTail(state.target) : state.target;
  }
  const boundary =
    revealSegmenter.segment(state.target).containing(state.revealed)?.index ??
    0;
  return state.target.slice(0, boundary);
};
const paintReveal = (node, state) =>
  renderMarkdownNow(node, visibleReveal(state), state.streaming);
const scheduleReveal = () => {
  if (revealFrame === null && revealing.size) {
    revealFrame = requestAnimationFrame(advanceReveals);
  }
};
const advanceReveals = (time) => {
  revealFrame = null;
  const elapsed = revealAt === null ? revealInterval : time - revealAt;
  if (elapsed >= revealInterval) {
    revealAt = time - (elapsed % revealInterval);
    for (const [node, state] of revealing) {
      if (!node.isConnected) {
        revealing.delete(node);
        continue;
      }
      state.revealed += revealStep(
        state.target.length - state.revealed,
        elapsed
      );
      paintReveal(node, state);
      if (state.revealed >= state.target.length) {
        revealing.delete(node);
      }
    }
    // Paced growth has no new native snapshot to trigger a measurement. Report
    // this frame directly, even when WebKit defers its ResizeObserver (hidden
    // windows); native's unchanged intent/anchor policy decides whether to follow.
    window.reportConversationHeight(true);
    window.renderConversationDiagrams();
  }
  if (!revealing.size) {
    revealAt = null;
  }
  scheduleReveal();
};
const releaseReveals = () => {
  if (revealFrame !== null) {
    cancelAnimationFrame(revealFrame);
  }
  revealFrame = null;
  revealAt = null;
  for (const [node, state] of revealing) {
    state.revealed = state.target.length;
    if (node.isConnected) {
      paintReveal(node, state);
    }
  }
  if (revealing.size) {
    window.reportConversationHeight(true);
  }
  revealing.clear();
  window.renderConversationDiagrams();
};
const renderMarkdown = (node, text, streaming) => {
  let state = revealStates.get(node);
  const pacing =
    streaming &&
    state?.streaming &&
    text.startsWith(state.target) &&
    revealSegmenter &&
    motionAllowed();
  if (!state) {
    state = { revealed: text.length, streaming, target: text };
    revealStates.set(node, state);
  }
  state.target = text;
  state.streaming = streaming;
  if (!pacing) {
    state.revealed = text.length;
  }
  paintReveal(node, state);
  if (state.revealed < text.length) {
    revealing.set(node, state);
    scheduleReveal();
  } else {
    revealing.delete(node);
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

const processLabels = new WeakMap();
// Initial updates run before attachment. Fit after insertion and before geometry
// reads too: hidden WebKit can defer ResizeObserver delivery indefinitely.
const fitProcessLabels = () => {
  for (const summary of content.querySelectorAll(".lesson-process > summary")) {
    processLabels.get(summary)?.fit();
  }
};
// CSS text-overflow describes line ends, not a middle mode (MDN, "Description"):
// https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/text-overflow
// Measure the system-sans label and retain both ends, with full help/accessible naming.
const processLabel = (summary, row, label, text) => {
  let full = text;
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  let lastFit = null;
  const fit = () => {
    const available = summary.clientWidth - 40; // 16pt folder, 12pt chevron, two 6pt gaps.
    const { font } = getComputedStyle(label);
    if (
      lastFit?.available === available &&
      lastFit.full === full &&
      lastFit.font === font
    ) {
      return;
    }
    lastFit = { available, font, full };
    let fitted = full;
    context.font = font;
    if (available > 0 && context.measureText(full).width > available) {
      const graphemes = revealSegmenter
        ? [...revealSegmenter.segment(full)].map((segment) => segment.segment)
        : Array.from(full);
      const shortened = (count) =>
        graphemes.slice(0, Math.ceil(count / 2)).join("") +
        "…" +
        graphemes.slice(graphemes.length - Math.floor(count / 2)).join("");
      let low = 0,
        high = graphemes.length;
      while (low < high) {
        const count = Math.ceil((low + high) / 2);
        if (context.measureText(shortened(count)).width <= available) {
          low = count;
        } else {
          high = count - 1;
        }
      }
      fitted = shortened(low);
    }
    if (label.textContent !== fitted) {
      label.textContent = fitted;
    }
  };
  const update = (value) => {
    full = value;
    summary.setAttribute("aria-label", full);
    summary.title = full;
    fit();
  };
  processLabels.set(summary, { fit, update });
  new ResizeObserver((_, observer) => {
    if (row.isConnected) {
      fit();
    }
    // ResizeObserver also delivers removals. Release the old generation's row.
    // https://drafts.csswg.org/resize-observer/#intro
    else {
      observer.disconnect();
    }
  }).observe(row);
  update(text);
};

const disclosureShell = (block, context) => {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  const row = document.createElement("span");
  row.className =
    block.kind === "process" ? "disclosure-row process-row" : "disclosure-row";
  if (block.kind === "process") {
    details.className = "lesson-process";
    const label = textElement("span", "process-label", block.text);
    row.append(icon("folder"), label, icon("chevron"));
    processLabel(summary, row, label, block.text);
  } else {
    row.append(icon("chevron"), textElement("span", null, block.text));
  }
  summary.append(row);
  if (block.kind === "process" && context.arriving) {
    enter(row);
  }
  // Paseo cc16ac6 agent-stream/disclosure.tsx:4–49 holds the trigger, not its height.
  // Native owns scrolling here; use its existing explicit anchor protocol on both toggles.
  summary.addEventListener("click", () => {
    anchorGeometry();
    keepAnchor = summary;
  });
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
  process: disclosureShell,
  response: responseShell,
  review: labelledShell("lesson-review", "review-kind"),
  reviewLater: (block) => {
    const node = document.createElement("button");
    node.className = "review-later";
    node.append(icon("bookmark"), textElement("span", null, "Review later"));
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
  const process = block.kind === "process";
  if (
    !state ||
    (state.shell !== shell &&
      !((markdown && state.markdown) || (process && state.process)))
  ) {
    state = {
      ...(Object.hasOwn(shells, block.kind) ? shells[block.kind] : leafShell)(
        block,
        context
      ),
      markdown,
      process,
      shell,
    };
    blockStates.set(state.node, state);
  }
  state.signature = signature;
  if (markdown) {
    state.node.classList.toggle("answer-text", block.face === "answer");
    renderMarkdown(state.node, block.text, context.streaming);
  } else if (state.host) {
    if (process) {
      processLabels.get(state.after).update(block.text);
    }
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
document.addEventListener("visibilitychange", () => {
  settleAll();
  releaseReveals();
});
// Looked up on first use, after the page has loaded, and kept for its change events.
let motionQuery = null;
const motionAllowed = () => {
  if (!motionQuery) {
    motionQuery = window.matchMedia("(prefers-reduced-motion: no-preference)");
    motionQuery.addEventListener("change", () => {
      settleAll();
      releaseReveals();
    });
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
const sectionNode = (id, appending, process) => {
  let node = sectionNodes.get(id);
  if (!node) {
    node = document.createElement("section");
    node.dataset.sectionId = id;
    sectionNodes.set(id, node);
    if (appending && !process) {
      enter(node);
    }
  }
  return node;
};
const applyAuthorship = (node, author) => {
  node.classList.toggle("learner-message", author === "learner");
  if (author) {
    node.setAttribute("role", "group");
    node.setAttribute(
      "aria-label",
      author === "learner" ? "Your message" : "Tutor message"
    );
  } else {
    node.removeAttribute("role");
    node.removeAttribute("aria-label");
  }
};
const applyHandoff = (node, held) => {
  // Keep the submitted native card and old page frame until this render is measured.
  // Spend the review fade after the layout swap, not behind the old frame.
  if (held) {
    settle(node);
    node.classList.add("handoff-pending");
  } else if (node.classList.contains("handoff-pending")) {
    node.classList.remove("handoff-pending");
    enter(node);
  }
};
window.renderConversation = (
  sections,
  generation,
  revision,
  handoff = null
) => {
  if (
    conversation?.generation === generation &&
    revision < conversation.revision
  ) {
    return;
  }
  if (conversation?.generation !== generation) {
    releaseReveals();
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
    const arriving = appending && !sectionNodes.has(section.id);
    const node = sectionNode(
      section.id,
      appending,
      section.blocks.some((block) => block.kind === "process")
    );
    applyHandoff(node, section.id === handoff);
    applyAuthorship(node, section.author);
    // An unclosed diagram fence is still being written only while streaming.
    // Native marks the in-flight reply (saved:<message>) with streaming: true;
    // finalizing changes only that flag, so completed nodes are reused. The
    // "progress" ID is an isolated fallback for snapshots without the flag.
    const streaming = section.streaming === true || section.id === "progress";
    const source = JSON.stringify([section.blocks, streaming]);
    if (sectionSources.get(node) !== source) {
      renderBlocks(node, null, section.blocks, {
        arriving,
        section: node,
        streaming,
      });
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
  fitProcessLabels();
  window.renderConversationDiagrams();
};

// Open choices use the same safe rich-label parser, but never enter saved history.
const asciiUppercase = /^[A-Z]$/u;
const composingChoiceInputs = new WeakSet();
let choices = null;
const choiceSnapshot = (kind = "draft") => ({
  card: choices.card,
  dontKnow: choices.unknown?.checked ?? false,
  generation: choices.generation,
  kind,
  other: choices.other?.value ?? "",
  otherSelected: choices.otherChoice?.checked ?? false,
  revision: choices.revision,
  ...(kind === "submit" ? { shortcutRevision: choices.shortcutRevision } : {}),
  selected: choices.options
    .filter(({ input }) => input.checked)
    .map(({ value }) => value),
});
const paintChoices = () => {
  for (const input of choices.root.querySelectorAll(
    'input:not([type="text"])'
  )) {
    input
      .closest(".open-choice")
      .classList.toggle("is-selected", input.checked);
  }
};
window.measureChoices = () => ({
  card: choices.card,
  generation: choices.generation,
  height: window.measureLesson(),
});
const publishChoices = (kind = "draft") => {
  choices.revision += 1;
  paintChoices();
  window.webkit?.messageHandlers?.choicesInput?.postMessage(
    choiceSnapshot(kind)
  );
};
window.patchChoices = (state) => {
  if (
    !choices ||
    state.card !== choices.card ||
    state.generation !== choices.generation
  ) {
    return;
  }
  // Preference ordering is independent of acknowledgments of DOM edits.
  if (state.shortcutRevision > choices.shortcutRevision) {
    choices.shortcutRevision = state.shortcutRevision;
    choices.submitChords = state.submitChords;
  }
  // During a snapshot only freezeChoices may take the DOM lock. An
  // unrelated patch must not end composition or undo a successful freeze.
  if (!state.flushing || state.disabled) {
    choices.root.disabled = state.disabled;
  }
  choices.root.style.setProperty(
    "--open-secondary",
    state.secondary ?? "GrayText"
  );
  if (state.revision < choices.revision) {
    return;
  }
  for (const { value, input } of choices.options) {
    input.checked = state.selected.includes(value);
  }
  if (choices.unknown) {
    choices.unknown.checked = state.dontKnow;
  }
  if (choices.otherChoice) {
    choices.otherChoice.checked = state.otherSelected;
    // Equal echoes leave the caret, selection and composition untouched.
    if (
      !composingChoiceInputs.has(choices.other) &&
      choices.other.value !== state.other
    ) {
      choices.other.value = state.other;
    }
  }
  choices.revision = state.revision;
  paintChoices();
};
window.freezeChoices = () => {
  // Disabling a composing editor would end composition and could commit a
  // partial candidate. Let the learner finish before taking the final input.
  if (composingChoiceInputs.has(choices.other)) {
    return null;
  }
  choices.root.disabled = true;
  return choiceSnapshot();
};
window.renderChoices = (payload) => {
  const root = document.createElement("fieldset");
  root.className = "open-choices";
  root.setAttribute("aria-label", "Your answer");
  choices = { ...payload.state, options: [], root };
  const row = (id, type) => {
    const node = document.createElement("div");
    node.className = "open-choice";
    const mark = document.createElement("span");
    mark.className = "option-mark";
    const input = document.createElement("input");
    input.id = id;
    input.type = type;
    input.name = "answer-choice";
    mark.append(input);
    const body = document.createElement("div");
    body.id = `${id}-label`;
    body.className = "option-content";
    input.setAttribute("aria-labelledby", body.id);
    node.append(mark, body);
    node.addEventListener("click", (event) => {
      if (!(event.target.closest("input") || root.disabled)) {
        input.click();
      }
    });
    root.append(node);
    return { body, input, node };
  };
  const changed = (input) => {
    if (input !== choices.unknown && choices.unknown) {
      choices.unknown.checked = false;
    }
    if (input === choices.unknown) {
      for (const option of choices.options) {
        option.input.checked = false;
      }
    }
    publishChoices();
  };
  const rich = (text) => {
    const node = document.createElement("div");
    node.className = "lesson-markdown answer-text";
    node.innerHTML = parser.parse(text, { async: false });
    return node;
  };
  for (const [index, option] of payload.options.entries()) {
    const item = row(`choice-${index}`, payload.multi ? "checkbox" : "radio");
    item.node.dataset.value = option.value;
    item.body.append(rich(option.markdown));
    if (option.description !== undefined) {
      item.body.append(rich(option.description));
    }
    item.input.addEventListener("change", () => changed(item.input));
    choices.options.push({ input: item.input, value: option.value });
  }
  if (payload.kind === "probe") {
    const item = row("choice-unknown", "radio");
    item.node.classList.add("open-unknown");
    item.body.textContent = "I don't know";
    choices.unknown = item.input;
    item.input.addEventListener("change", () => changed(item.input));
  } else {
    const item = row("choice-other", payload.multi ? "checkbox" : "radio");
    item.input.setAttribute("aria-label", "Other");
    item.input.removeAttribute("aria-labelledby");
    const editor = document.createElement("input");
    editor.type = "text";
    editor.id = "other-answer";
    editor.placeholder = "Type your own answer…";
    editor.setAttribute("aria-label", "Other answer");
    item.body.append(editor);
    choices.other = editor;
    choices.otherChoice = item.input;
    item.input.addEventListener("change", () => changed(item.input));
    editor.addEventListener("input", () => {
      item.input.checked = true;
      publishChoices();
    });
    editor.addEventListener("compositionstart", () => {
      composingChoiceInputs.add(editor);
    });
    editor.addEventListener("compositionend", () => {
      composingChoiceInputs.delete(editor);
    });
    editor.addEventListener("keydown", (event) => {
      if (
        choices.root !== root ||
        root.disabled ||
        document.activeElement !== editor ||
        composingChoiceInputs.has(editor) ||
        event.isComposing ||
        event.defaultPrevented
      ) {
        return;
      }
      // event.key is logical (layout-dependent), unlike event.code.
      const { key } = event;
      let logicalKey = asciiUppercase.test(key) ? key.toLowerCase() : key;
      if (key === "Enter") {
        logicalKey = "return";
      }
      if (
        !choices.submitChords.some(
          (chord) =>
            chord.key === logicalKey &&
            chord.command === event.metaKey &&
            chord.option === event.altKey &&
            chord.shift === event.shiftKey &&
            chord.control === event.ctrlKey
        )
      ) {
        return;
      }
      event.preventDefault();
      if (!event.repeat) {
        publishChoices("submit");
      }
    });
  }
  content.replaceChildren(root);
  window.patchChoices(payload.state);
  return window.measureChoices();
};
new ResizeObserver(() => {
  if (choices) {
    window.webkit?.messageHandlers?.choicesHeight?.postMessage(
      window.measureChoices()
    );
  }
}).observe(content);
