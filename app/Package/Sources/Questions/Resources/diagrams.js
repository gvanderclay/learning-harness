// Mermaid is loaded only when the conversation contains a diagram, never for
// renderLesson's small current-question fragments.
(() => {
  const appearance = matchMedia("(prefers-color-scheme: dark)");
  const records = new WeakMap();
  let epoch = 0;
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
  const figures = () => [
    ...document.querySelectorAll("#content.conversation .diagram"),
  ];
  const prepare = () => {
    for (const code of document.querySelectorAll(
      "#content.conversation pre > code.language-mermaid"
    )) {
      if (code.closest(".diagram")) {
        continue;
      }
      const figure = document.createElement("figure");
      figure.className = "diagram";
      records.set(figure, { epoch: -1, source: code.textContent });
      const pre = code.parentElement;
      pre.replaceWith(figure);
      figure.append(pre);
    }
  };
  const report = () => {
    window.webkit?.messageHandlers?.conversationHeight?.postMessage(
      window.measureConversation()
    );
  };
  const inertSVG = (svg) => {
    const output = document.createElement("div");
    output.innerHTML = svg;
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
  const draw = async (figure) => {
    const record = records.get(figure);
    const requested = epoch;
    record.epoch = requested;
    serial += 1;
    const id = `lesson-diagram-${serial}`;
    try {
      const mermaid = await load();
      if (!figure.isConnected || requested !== epoch) {
        return;
      }
      mermaid.initialize({
        securityLevel: "strict",
        startOnLoad: false,
        theme: appearance.matches ? "dark" : "default",
      });
      const { svg } = await mermaid.render(id, record.source);
      if (!figure.isConnected || requested !== epoch) {
        return;
      }
      figure.replaceChildren(...inertSVG(svg));
      figure.dataset.diagramState = "rendered";
    } catch {
      if (figure.isConnected && requested === epoch) {
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = record.source;
        pre.append(code);
        figure.replaceChildren(pre);
        figure.dataset.diagramState = "fallback";
      }
    } finally {
      document.querySelector(`#d${id}`)?.remove();
      if (figure.isConnected) {
        report();
      }
    }
  };
  const pending = () =>
    figures().find((figure) => records.get(figure)?.epoch !== epoch);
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
          if (
            figures().some((figure) => records.get(figure)?.epoch !== epoch)
          ) {
            return window.renderConversationDiagrams();
          }
        });
    }
    return running;
  };
  appearance.addEventListener("change", () => {
    epoch += 1;
    window.renderConversationDiagrams();
  });
})();
