// Mermaid is loaded only when the conversation contains a diagram, never for
// renderLesson's small current-question fragments.
//
// A figure never shows its Mermaid source as a loading state: the source stays
// in a hidden <pre> until the diagram renders (then it is removed) or fails
// (then it is shown with an explanation). A streaming fence that has not closed
// yet is "incomplete" and is never parsed. When a rendered diagram's source
// changes, its slot keeps the old figure visible until the replacement settles.
const diagramWhitespace = /\s+/u;

(() => {
  const appearance = matchMedia("(prefers-color-scheme: dark)");
  const records = new WeakMap();
  // Bounded: one entry per (theme, source) pair, oldest evicted first.
  const cache = new Map();
  const cacheLimit = 24;
  // Unique per page, so a cached SVG inserted twice never repeats an ID.
  const nonce = Math.random().toString(36).slice(2, 10);
  let serial = 0;
  let running = null;
  let library = null;
  const load = () => {
    if (!library) {
      library = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "Vendor/mermaid.min.js";
        script.onload = () => resolve(window.mermaid);
        script.onerror = () =>
          reject(new Error("Diagram library could not be loaded"));
        document.head.append(script);
      });
    }
    return library;
  };
  const theme = () => (appearance.matches ? "dark" : "light");
  // Mermaid 12.3.0 theme-base (dist/chunks/mermaid.core/chunk-BG4553SI.mjs:
  // 209–264,552–565) supports these overrides, but its colour math needs concrete
  // colours rather than CSS system keywords/color-mix. Resolve our semantic tokens
  // in this page's appearance, then hand the library neutral hex values.
  const neutralTheme = () => {
    const probe = document.createElement("span");
    probe.hidden = true;
    document.body.append(probe);
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    const resolve = (color) => {
      probe.style.color = color;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = getComputedStyle(probe).color;
      context.fillRect(0, 0, 1, 1);
      return `#${[...context.getImageData(0, 0, 1, 1).data]
        .slice(0, 3)
        .map((value) => value.toString(16).padStart(2, "0"))
        .join("")}`;
    };
    const fill = resolve("Canvas"),
      ink = resolve("CanvasText"),
      rule = resolve("var(--review-rule)"),
      quiet = resolve("var(--review-secondary)");
    probe.remove();
    return {
      activationBkgColor: fill,
      activationBorderColor: rule,
      arrowheadColor: quiet,
      background: fill,
      clusterBkg: fill,
      clusterBorder: rule,
      darkMode: appearance.matches,
      edgeLabelBackground: fill,
      lineColor: quiet,
      noteBkgColor: fill,
      noteBorderColor: rule,
      noteTextColor: ink,
      primaryBorderColor: rule,
      primaryColor: fill,
      primaryTextColor: ink,
      secondaryBorderColor: rule,
      secondaryColor: fill,
      secondaryTextColor: ink,
      signalColor: quiet,
      signalTextColor: ink,
      tertiaryBorderColor: rule,
      tertiaryColor: fill,
      tertiaryTextColor: ink,
      useGradient: false,
    };
  };
  const keyOf = (themeName, source) => `${themeName}\n${source}`;
  const nextID = () => {
    serial += 1;
    return `lesson-diagram-${serial}-${nonce}`;
  };
  const remembered = (key) => {
    const entry = cache.get(key);
    if (entry) {
      cache.delete(key);
      cache.set(key, entry);
    }
    return entry;
  };
  const remember = (key, entry) => {
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > cacheLimit) {
      cache.delete(cache.keys().next().value);
    }
  };
  const figures = () => [
    ...document.querySelectorAll("#content.conversation .diagram"),
  ];
  const report = () => window.reportConversationHeight();
  const statusElement = (tag, text) => {
    const status = document.createElement(tag);
    status.className = "diagram-status";
    status.textContent = text;
    return status;
  };
  const sourceElement = (source, hidden) => {
    const pre = document.createElement("pre");
    const code = document.createElement("code");
    code.className = "language-mermaid";
    code.textContent = source;
    pre.append(code);
    pre.hidden = hidden;
    return pre;
  };
  const pendingState = (record) =>
    record.incomplete ? "incomplete" : "pending";
  const showPending = (figure, record) => {
    figure.dataset.diagramState = pendingState(record);
    figure.setAttribute("aria-busy", "true");
    figure.replaceChildren(
      statusElement("span", "Drawing diagram…"),
      sourceElement(record.source, true)
    );
  };
  const regExpSpecial = /[.*+?^${}()|[\]\\/]/gu;
  const idListAttributes = new Set(["aria-describedby", "aria-labelledby"]);
  const escapeRegExp = (text) => text.replace(regExpSpecial, "\\$&");
  // Every inserted copy gets its own IDs: Mermaid emits the render ID, but also
  // node, marker and title IDs that repeat across identical diagrams. Local
  // references (url(#…), CSS selectors, ARIA ID lists) follow the rename.
  const assignIDs = (root, prefix) => {
    const renamed = new Map();
    let index = 0;
    for (const node of root.querySelectorAll("[id]")) {
      const next = index === 0 ? prefix : `${prefix}-${index}`;
      index += 1;
      if (!renamed.has(node.id)) {
        renamed.set(node.id, next);
      }
      node.id = next;
    }
    return renamed;
  };
  const referenceRewriter = (renamed) => {
    const pattern = new RegExp(
      `#(?<id>${[...renamed.keys()]
        .sort((a, b) => b.length - a.length)
        .map(escapeRegExp)
        .join("|")})(?![\\w-])`,
      "gu"
    );
    return (text) =>
      text.replace(pattern, (...match) => `#${renamed.get(match.at(-1).id)}`);
  };
  const rewriteAttribute = (attribute, renamed, rewrite) => {
    if (attribute.name === "id") {
      return;
    }
    if (idListAttributes.has(attribute.name)) {
      attribute.value = attribute.value
        .split(diagramWhitespace)
        .map((id) => renamed.get(id) ?? id)
        .join(" ");
    } else if (attribute.value.includes("#")) {
      attribute.value = rewrite(attribute.value);
    }
  };
  const renameIDs = (root, prefix) => {
    const renamed = assignIDs(root, prefix);
    if (renamed.size === 0) {
      return;
    }
    const rewrite = referenceRewriter(renamed);
    for (const style of root.querySelectorAll("style")) {
      style.textContent = rewrite(style.textContent);
    }
    for (const node of root.querySelectorAll("*")) {
      for (const attribute of node.attributes) {
        rewriteAttribute(attribute, renamed, rewrite);
      }
    }
  };
  const inertSVG = (svg, prefix) => {
    const output = document.createElement("div");
    output.innerHTML = svg;
    renameIDs(output, prefix);
    // Keep links and images inert; never bind Mermaid's interactive actions.
    for (const node of output.querySelectorAll("script, iframe, image, img")) {
      node.remove();
    }
    for (const node of output.querySelectorAll("*")) {
      node.removeAttribute("href");
      node.removeAttribute("xlink:href");
    }
    return [...output.childNodes];
  };
  // A superseded figure stays visible in its slot until the newest settles.
  const settle = (figure) => {
    figure.hidden = false;
    const slot = figure.parentElement;
    if (slot?.classList.contains("diagram-slot")) {
      for (const other of [...slot.children]) {
        if (other !== figure) {
          other.remove();
        }
      }
    }
  };
  const apply = (figure, entry) => {
    const scroller = document.createElement("div");
    scroller.className = "diagram-scroll";
    scroller.append(...inertSVG(entry.svg, nextID()));
    figure.replaceChildren(scroller);
    const expand = document.createElement("button");
    expand.type = "button";
    expand.className = "diagram-expand";
    expand.setAttribute("aria-label", "Expand diagram");
    expand.title = "Expand diagram";
    expand.innerHTML =
      '<span aria-hidden="true"></span><span aria-hidden="true"></span>';
    expand.addEventListener("click", () => {
      window.webkit?.messageHandlers?.diagramFocus?.postMessage({
        svg: figure.querySelector("svg").outerHTML,
      });
    });
    figure.append(expand);
    figure.dataset.diagramState = "rendered";
    figure.removeAttribute("aria-busy");
    settle(figure);
  };
  const fail = (figure, record) => {
    figure.replaceChildren(
      statusElement(
        "figcaption",
        "This diagram could not be drawn, so its source is shown."
      ),
      sourceElement(record.source, false)
    );
    figure.dataset.diagramState = "fallback";
    figure.removeAttribute("aria-busy");
    settle(figure);
  };
  const needsDraw = (record) =>
    record &&
    !record.incomplete &&
    !record.superseded &&
    record.attempted !== keyOf(theme(), record.source);
  const fromCache = (figure) => {
    const record = records.get(figure);
    if (!needsDraw(record)) {
      return false;
    }
    const key = keyOf(theme(), record.source);
    const entry = remembered(key);
    if (!entry) {
      return false;
    }
    record.attempted = key;
    apply(figure, entry);
    return true;
  };
  const createFigure = (source, incomplete) => {
    const figure = document.createElement("figure");
    figure.className = "diagram";
    const record = { attempted: null, incomplete, source, superseded: false };
    records.set(figure, record);
    showPending(figure, record);
    return figure;
  };
  const current = (figure, record, source, themeName) =>
    figure.isConnected &&
    !record.superseded &&
    record.source === source &&
    theme() === themeName;
  const draw = async (figure) => {
    const record = records.get(figure);
    const { source } = record;
    const themeName = theme();
    const key = keyOf(themeName, source);
    record.attempted = key;
    const cached = remembered(key);
    if (cached) {
      apply(figure, cached);
      report();
      return;
    }
    const id = nextID();
    try {
      const mermaid = await load();
      if (!current(figure, record, source, themeName)) {
        return;
      }
      mermaid.initialize({
        fontFamily: "system-ui, sans-serif",
        securityLevel: "strict",
        startOnLoad: false,
        theme: "base",
        themeVariables: {
          ...neutralTheme(),
          dropShadow: "none",
          fontFamily: "system-ui, sans-serif",
        },
      });
      const { svg } = await mermaid.render(id, source);
      remember(key, { id, svg });
      if (!current(figure, record, source, themeName)) {
        return;
      }
      apply(figure, { id, svg });
    } catch {
      if (current(figure, record, source, themeName)) {
        fail(figure, record);
      }
    } finally {
      document.querySelector(`#d${id}`)?.remove();
      if (figure.isConnected) {
        report();
      }
    }
  };
  // Figures parsed from nested Markdown (lists, quotes) arrive as HTML.
  const prepare = () => {
    for (const figure of figures()) {
      if (records.has(figure) || figure.classList.contains("diagram-slot")) {
        continue;
      }
      records.set(figure, {
        attempted: null,
        incomplete: figure.dataset.diagramState === "incomplete",
        source: figure.querySelector("pre > code")?.textContent ?? "",
        superseded: false,
      });
      fromCache(figure);
    }
  };
  const pending = () =>
    figures().find((figure) => needsDraw(records.get(figure)));
  const drain = async () => {
    // Sequential rendering is deliberate: Mermaid shares renderer state.
    // Re-scan live nodes rather than queueing obsolete document snapshots.
    let next = pending();
    while (next) {
      // biome-ignore lint/performance/noAwaitInLoops: Only one Mermaid render may be in flight.
      await draw(next);
      next = pending();
    }
  };
  window.renderConversationDiagrams = () => {
    prepare();
    if (!running) {
      running = Promise.resolve()
        .then(drain)
        .finally(() => {
          running = null;
          if (pending()) {
            return window.renderConversationDiagrams();
          }
        });
    }
    return running;
  };
  window.lessonDiagrams = {
    // A stable container for one top-level fence; it survives source changes.
    createSlot(source, incomplete) {
      const slot = document.createElement("div");
      slot.className = "diagram-slot";
      const figure = createFigure(source, incomplete);
      slot.append(figure);
      fromCache(figure);
      return slot;
    },
    figureMarkup: (source, incomplete) =>
      createFigure(source, incomplete).outerHTML,
    updateSlot(slot, source, incomplete) {
      const newest = slot.firstElementChild;
      const record = records.get(newest);
      if (record.source === source) {
        if (record.incomplete !== incomplete) {
          record.incomplete = incomplete;
          if (newest.hasAttribute("aria-busy")) {
            newest.dataset.diagramState = pendingState(record);
          }
        }
        return;
      }
      if (newest.hasAttribute("aria-busy")) {
        // Never drawn: update the hidden source in place.
        record.source = source;
        record.incomplete = incomplete;
        record.attempted = null;
        newest.dataset.diagramState = pendingState(record);
        const code = newest.querySelector("pre > code");
        if (code) {
          code.textContent = source;
        }
        return;
      }
      const replacement = createFigure(source, incomplete);
      record.superseded = true;
      newest.dataset.diagramSuperseded = "true";
      replacement.hidden = true;
      slot.prepend(replacement);
      fromCache(replacement);
    },
  };
  appearance.addEventListener("change", () => {
    window.renderConversationDiagrams();
  });
})();

// LearnHarness 713377f components/pan-zoom.ts, copied fit-floor geometry.
// Native focus sheets reuse the already rendered, inert SVG; no second Mermaid render.
window.createDiagramFocus = (host, markup) => {
  host.innerHTML = markup;
  const svg = host.querySelector("svg");
  const box = svg.viewBox.baseVal;
  const size = { h: box.height, w: box.width };
  svg.style.width = `${size.w}px`;
  svg.style.height = `${size.h}px`;
  svg.style.maxWidth = "none";
  let view = { x: 0, y: 0, zoom: 1 };
  let floor = 1;
  let drag = null;
  let settled = false;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const viewport = () => ({ h: host.clientHeight, w: host.clientWidth });
  const centered = (scale) => {
    const v = viewport();
    return {
      x: (v.w - size.w * scale) / 2,
      y: (v.h - size.h * scale) / 2,
      zoom: scale,
    };
  };
  const paint = () => {
    svg.style.transition =
      drag || !settled || reducedMotion.matches
        ? "none"
        : "transform 180ms ease-out";
    svg.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`;
    host.style.cursor = drag ? "grabbing" : "grab";
    if (view.zoom <= floor) {
      host.style.cursor = "default";
    }
  };
  const fit = () => {
    view = centered(floor);
    paint();
  };
  let previousSize = null;
  const resize = () => {
    const v = viewport();
    if (previousSize?.w === v.w && previousSize?.h === v.h) {
      return;
    }
    const wasFitted = !previousSize || view.zoom <= floor + 1e-9;
    previousSize = v;
    floor = Math.max(
      0.02,
      Math.min((v.w - 16) / size.w, (v.h - 16) / size.h, 1.5)
    );
    if (wasFitted || view.zoom <= floor) {
      fit();
    } else {
      paint();
    }
  };
  const zoom = (
    factor,
    x = host.clientWidth / 2,
    y = host.clientHeight / 2
  ) => {
    const next = Math.min(Math.max(view.zoom * factor, floor), 4);
    if (next === view.zoom) {
      return;
    }
    if (next <= floor) {
      fit();
      return;
    }
    const k = next / view.zoom;
    view = { x: x - (x - view.x) * k, y: y - (y - view.y) * k, zoom: next };
    paint();
  };
  host.onpointerdown = (e) => {
    if (e.button !== 0 || view.zoom <= floor) {
      return;
    }
    drag = { px: e.clientX, py: e.clientY, x: view.x, y: view.y };
    host.setPointerCapture(e.pointerId);
    paint();
  };
  host.onpointermove = (e) => {
    if (!drag || view.zoom <= floor) {
      return;
    }
    view = {
      ...view,
      x: drag.x + e.clientX - drag.px,
      y: drag.y + e.clientY - drag.py,
    };
    paint();
  };
  const endDrag = () => {
    drag = null;
    paint();
  };
  host.onpointerup = endDrag;
  host.onpointercancel = endDrag;
  // Unlike the reading view, the sheet uses ordinary WebKit wheel delivery.
  host.onwheel = (e) => {
    e.preventDefault();
    const rect = host.getBoundingClientRect();
    zoom(
      Math.exp(-e.deltaY * (e.deltaMode === 1 ? 16 : 1) * 0.0015),
      e.clientX - rect.left,
      e.clientY - rect.top
    );
  };
  const observer = new ResizeObserver(resize);
  observer.observe(host);
  resize();
  // Apply the initial fit with transitions off before allowing smooth user zoom.
  svg.getBoundingClientRect();
  settled = true;
  paint();
  reducedMotion.addEventListener("change", paint);
  return {
    fit,
    get state() {
      return { ...view, floor, height: size.h, width: size.w };
    },
    zoom,
  };
};
