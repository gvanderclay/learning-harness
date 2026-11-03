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
    math("inlineDollar", "inline", /^\$(?<math>[^\n$]+?)\$/u, /\$/u),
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
const resizeObserver = new ResizeObserver(() => {
  const height = Math.ceil(
    document.querySelector("#content").getBoundingClientRect().height + 16
  );
  window.webkit?.messageHandlers?.lessonHeight?.postMessage(height);
});
resizeObserver.observe(document.querySelector("#content"));

window.renderLesson = (text) => {
  const content = document.querySelector("#content");
  content.innerHTML = parser.parse(text, { async: false });
  return Math.ceil(content.getBoundingClientRect().height + 16);
};
