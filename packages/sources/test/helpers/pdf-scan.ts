import assert from "node:assert/strict";
import { openPdfBytes } from "../../src/pdf-ops.ts";

/** Count real page operations, not just library-level cache calls. */
export function scanCounter() {
  const counts = { opens: 0, operators: 0, pages: 0, text: 0 };
  return {
    assertOneWalk: () =>
      assert.deepEqual(counts, { opens: 1, operators: 3, pages: 3, text: 3 }),
    counts,
    open: async (data: Uint8Array) => {
      counts.opens += 1;
      const opened = await openPdfBytes(data);
      const getPage = opened.doc.getPage.bind(opened.doc);
      opened.doc.getPage = async (n) => {
        counts.pages += 1;
        const page = await getPage(n);
        const text = page.getTextContent.bind(page);
        const operators = page.getOperatorList.bind(page);
        page.getTextContent = (...args) => {
          counts.text += 1;
          return text(...args);
        };
        page.getOperatorList = (...args) => {
          counts.operators += 1;
          return operators(...args);
        };
        return page;
      };
      return opened;
    },
  };
}
