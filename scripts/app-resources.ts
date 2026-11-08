import { copyFile, cp, mkdir } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const destination = join(
  root,
  "app/Package/Sources/Questions/Resources/Vendor"
);
await mkdir(destination, { recursive: true });
await Promise.all([
  copyFile(
    join(root, "node_modules/mermaid/dist/mermaid.min.js"),
    join(destination, "mermaid.min.js")
  ),
  copyFile(
    join(root, "node_modules/mermaid/LICENSE"),
    join(destination, "mermaid-LICENSE")
  ),
  copyFile(
    join(root, "node_modules/marked/lib/marked.umd.js"),
    join(destination, "marked.js")
  ),
  copyFile(
    join(root, "node_modules/marked/LICENSE"),
    join(destination, "marked-LICENSE.md")
  ),
  // highlight.js's prebuilt browser file: the common language set, global hljs.
  copyFile(
    join(root, "node_modules/@highlightjs/cdn-assets/highlight.min.js"),
    join(destination, "highlight.js")
  ),
  copyFile(
    join(root, "node_modules/@highlightjs/cdn-assets/LICENSE"),
    join(destination, "highlight-LICENSE")
  ),
  copyFile(
    join(root, "node_modules/katex/dist/katex.min.js"),
    join(destination, "katex.js")
  ),
  copyFile(
    join(root, "node_modules/katex/dist/katex.min.css"),
    join(destination, "katex.css")
  ),
  copyFile(
    join(root, "node_modules/katex/LICENSE"),
    join(destination, "katex-LICENSE")
  ),
  cp(join(root, "node_modules/katex/dist/fonts"), join(destination, "fonts"), {
    recursive: true,
  }),
]);
