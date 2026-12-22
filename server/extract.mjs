import { Worker, workerData, parentPort, isMainThread } from 'node:worker_threads';
import { fromBufferPromise } from 'yauzl';
import { SaxesParser } from 'saxes';

const maxText = 200000;
const utf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);
const guard = (ok) => { if (!ok) throw new Error('Dokumen terlalu besar atau tidak valid.'); };

async function office(bytes, word) {
  const zip = await fromBufferPromise(bytes, { lazyEntries: true });
  const xml = new Map();
  let remaining = 20 * 1024 * 1024;
  try {
    guard(zip.entryCount < 2000);
    for await (const entry of zip.eachEntry()) {
      if (!(word ? entry.fileName === 'word/document.xml' : /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(entry.fileName))) continue;
      guard(entry.uncompressedSize <= remaining && !entry.isEncrypted());
      const chunks = [];
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        remaining -= chunk.length;
        guard(remaining >= 0);
        chunks.push(chunk);
      }
      xml.set(entry.fileName, utf8(Buffer.concat(chunks)));
    }
  } finally { zip.close(); }
  const strings = [];
  let result = '';
  for (const [file, data] of [...xml].sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }))) {
    const shared = file === 'xl/sharedStrings.xml';
    if (!word && !shared) result += '\n' + file.split('/').at(-1).replace('.xml', '') + '\n';
    let current = '', cellType = '', capture = false;
    const parser = new SaxesParser();
    const tag = (node) => node.name.split(':').at(-1);
    parser.on('doctype', () => guard(false));
    parser.on('opentag', (node) => {
      const name = tag(node);
      if (name === 'c') cellType = node.attributes.t;
      if (name === 'c' || name === 'si') current = '';
      if (name === 't' || (!word && name === 'v')) capture = true;
      if (word && ['tab', 'br'].includes(name)) result += ' ';
    });
    parser.on('text', (text) => {
      if (!capture) return;
      if (word) result += text; else current += text;
      guard(result.length + current.length <= maxText);
    });
    parser.on('closetag', (node) => {
      const name = tag(node);
      if (name === 't' || name === 'v') capture = false;
      if (shared && name === 'si') strings.push(current);
      if (!word && name === 'c') result += (cellType === 's' ? strings[Number(current)] ?? '' : current) + '\t';
      if (word ? name === 'p' : name === 'row') result += '\n';
      guard(result.length <= maxText);
    });
    parser.write(data).close();
  }
  if (!word) guard(result.replace(/^sheet\d+$/gm, '').trim().length);
  return result;
}

async function pdf(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const job = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  try {
    const document = await job.promise;
    guard(document.numPages <= 150);
    let result = '';
    for (let i = 1; i <= document.numPages; i++) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map((item) => item.str ?? '').join(' ').trim();
      if (text) result += '\nHalaman ' + i + '\n' + text;
      guard(result.length <= maxText);
      page.cleanup();
    }
    return result;
  } finally { await job.destroy(); }
}

async function extract({ bytes, ext }) {
  const buffer = Buffer.from(bytes);
  const source = ext === 'pdf' ? await pdf(buffer) : ['xlsx', 'docx'].includes(ext)
    ? await office(buffer, ext === 'docx') : utf8(buffer);
  const text = source.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  guard(text.length && text.length <= maxText && !text.includes('\0'));
  return text;
}

if (!isMainThread && workerData?.extractOffice) {
  extract(workerData).then((text) => parentPort.postMessage(text), () => parentPort.postMessage(null));
}

// Parsing terpisah agar dokumen bermasalah tidak menghentikan penjadwal dan API.
export function extractText(bytes, ext) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 192 },
      workerData: { extractOffice: true, bytes, ext } });
    const timer = setTimeout(() => worker.terminate(), 20000);
    worker.once('message', (text) => { if (text) resolve(text); else reject(new Error('Dokumen tidak terbaca.')); });
    worker.once('error', reject);
    worker.once('exit', () => { clearTimeout(timer); reject(new Error('Pemrosesan dokumen berhenti.')); });
  });
}
