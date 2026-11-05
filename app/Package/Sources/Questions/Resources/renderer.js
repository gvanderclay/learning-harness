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
window.renderLesson = (text) => {
  content.innerHTML = parser.parse(text, { async: false });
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
      "section, .lesson-label, .lesson-heading, .lesson-subheading, p, li, pre, table, blockquote, h1, h2, h3, h4, h5, h6, summary"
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
window.measureConversation = () => {
  measurement += 1;
  return {
    anchors: anchorGeometry(),
    contentApplied: conversation !== null,
    generation: conversation?.generation,
    height: Math.ceil(content.getBoundingClientRect().height),
    measurement,
    revision: conversation?.revision,
  };
};

const blockElement = (block, section) => {
  if (block.kind === "disclosure") {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = block.text;
    details.append(summary);
    for (const child of block.children) {
      details.append(blockElement(child, section));
    }
    details.addEventListener("toggle", () => {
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
    return details;
  }
  const tag = { heading: "h2", subheading: "h3" }[block.kind] ?? "div";
  const element = document.createElement(tag);
  element.className = `lesson-${block.kind}`;
  if (block.kind === "markdown") {
    element.innerHTML = parser.parse(block.text, { async: false });
  } else {
    element.textContent = block.text;
  }
  return element;
};

// Section IDs are data, never interpolated into HTML or selector strings.
const sectionNodes = new Map();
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
  const keep = new Set();
  let position = content.firstElementChild;
  for (const section of sections) {
    keep.add(section.id);
    let node = sectionNodes.get(section.id);
    if (!node) {
      node = document.createElement("section");
      node.dataset.sectionId = section.id;
      sectionNodes.set(section.id, node);
    }
    const source = JSON.stringify(section.blocks);
    if (node.dataset.source !== source) {
      node.replaceChildren(
        ...section.blocks.map((block) => blockElement(block, node))
      );
      node.dataset.source = source;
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
