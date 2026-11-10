import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { memoryFolders, PdfLibrary } from "../../src/index.ts";

const home = mkdtempSync(join(tmpdir(), "pdf-copied-tests-"));
after(() => rmSync(home, { force: true, recursive: true }));
const protection = { home, protectedRoots: [join(home, "store")] };
const library = new PdfLibrary({
  protection,
  storeDirectory: join(home, "store"),
});
const folders = memoryFolders();
await folders.write({ folders: ["/"] });
export const access = { folders, protection };
export const pdfInfo = (path: string) => library.info(path, access);
export const pdfExtract = (path: string, pages: string) =>
  library.extract(path, access, pages);
export const pdfSearch = (
  path: string,
  query: string,
  options?: { literal?: boolean; contextLines?: number }
) => library.search(path, access, query, options);
export const pdfProbe = (path: string) => library.probe(path, access);
export const renderPdfPages = (
  path: string,
  pages: number[],
  options?: { dpi?: number }
) => library.render(path, access, pages, options);
