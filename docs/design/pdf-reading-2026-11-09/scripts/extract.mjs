// usage: node extract.mjs <pdf.mjs> <out.json> <book.pdf>...
// Produces passages of ~250 words, each tagged with book + start page (passages do not cross pages
// unless a page is short; then they carry a page range).
const pdfjs = await import(process.argv[2]);
const fs = await import('node:fs');
const out = process.argv[3];
const passages = [];
const TARGET = 250;
for (const f of process.argv.slice(4)) {
  const book = f.split('/').pop().includes('Kleppmann') ? 'DDIA' : 'Xu';
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(f)), isEvalSupported: false }).promise;
  let buf = [], startPage = null, endPage = null;
  const flush = () => {
    if (buf.length) passages.push({ book, page: startPage, endPage, text: buf.join(' ') });
    buf = []; startPage = null;
  };
  for (let i = 1; i <= doc.numPages; i++) {
    const txt = (await (await doc.getPage(i)).getTextContent()).items.map(x => x.str ?? '').join(' ').replace(/\s+/g, ' ').trim();
    const words = txt.split(' ').filter(Boolean);
    let k = 0;
    while (k < words.length) {
      if (startPage === null) startPage = i;
      endPage = i;
      const take = Math.min(TARGET - buf.length, words.length - k);
      buf.push(...words.slice(k, k + take)); k += take;
      if (buf.length >= TARGET) flush();
    }
    // end passage at page end if it already has a reasonable size, so page tags stay precise
    if (buf.length >= 120) flush();
  }
  flush();
  console.log(book, doc.numPages, 'pages');
}
fs.writeFileSync(out, JSON.stringify(passages));
const words = passages.reduce((a, p) => a + p.text.split(' ').length, 0);
console.log(passages.length, 'passages', words, 'words');
