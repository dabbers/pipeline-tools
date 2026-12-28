import { developer } from './developer.js';
import { language } from "./language.js";
import Papa from 'papaparse';
import { diffLines } from 'diff';
import { PDFDocument, degrees, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import { tool, string, number } from './components.js';

const transform = (id, description, fn, params) => tool(id, description,
  ({ data }, options) => ({ type: 'text', data: fn(String(data), options) }), params);
const pretty = value => JSON.stringify(value, null, 2);
const pdf = async doc => ({ type: 'pdf', mimeType: 'application/pdf', data: new Uint8Array(await doc.save()) });
const edit = (name, description, fn, params) => tool('pdf/' + name, description, async ({ data }, options) => {
  const doc = await PDFDocument.load(data);
  await fn(doc, options);
  return pdf(doc);
}, params, 'pdf');

function pageRange(range,count) {
  const match=/^(\d+)(?:\s*-\s*(\d+))?$/.exec(range.trim());
  if (!match) throw Error('Invalid page range');
  const start=Number(match[1]), end=Number(match[2] ?? match[1]);
  if (start<1 || end<start || end>count) throw Error('Invalid page range');
  return Array.from({length:end-start+1},(_,i)=>start-1+i);
}

export const portable = [
  ...language, ...developer,
  transform('developer/csv-json', 'Convert CSV with headers to JSON', s => {
    const result = Papa.parse(s, { header: true, skipEmptyLines: true });
    if (result.errors.some(e => e.code !== 'UndetectableDelimiter')) throw Error(result.errors[0].message);
    return pretty(result.data);
  }),
  transform('developer/json-csv', 'Convert a JSON array to CSV', s => Papa.unparse(JSON.parse(s), { escapeFormulae: true })),
  transform('developer/password', 'Generate a random password (input ignored)', (_, { length }) =>
    Array.from(crypto.getRandomValues(new Uint8Array(length)), n =>
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'[n % 64]).join(''), [number('length', 24, 8, 256)]),
  transform('developer/unicode', 'Inspect Unicode code points', s =>
    Array.from(s, c => c + ' U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).join('\n')),
  transform('developer/diff', 'Compare lines with another text', (s, p) => pretty(diffLines(s, p.other)), [string('other')]),
  transform('developer/regex', 'List matches for a regular expression', (s, p) =>
    pretty(Array.from(s.matchAll(new RegExp(p.pattern, 'gu')), m => ({ index: m.index, match: m[0], groups:m.slice(1), named:m.groups }))), [string('pattern')]),
  transform('developer/jwt-decode', 'Read JWT header and claims without verifying authenticity', s => {
    const parts = s.trim().split('.');
    if (parts.length !== 3) throw Error('Expected a JWT');
    const decode = part => JSON.parse(new TextDecoder().decode(Uint8Array.from(
      atob(part.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0))));
    return pretty({ header: decode(parts[0]), claims: decode(parts[1]), verified: false });
  }),
  transform('text/clean-link', 'Strip common tracking parameters', s => {
    let url = new URL(s);
    const destination = /(^|\.)google\.com$/.test(url.hostname) && url.pathname==='/url' ?
      url.searchParams.get('q') || url.searchParams.get('url') :
      /(^|\.)facebook\.com$/.test(url.hostname) && url.pathname==='/l.php' ? url.searchParams.get('u') : null;
    if (destination && /^https?:\/\//i.test(destination)) url = new URL(destination);
    for (const key of [...url.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|msclkid$)/i.test(key)) url.searchParams.delete(key);
    return url.href;
  }),
  transform('text/word-count', 'Count words, lines and Unicode characters', s => pretty({
    sentences:s.match(/[^.!?]+[.!?]+|[^.!?]+$/g)?.filter(v=>v.trim()).length ?? 0,
    paragraphs:s.split(/\n\s*\n/).filter(v=>v.trim()).length,
    readingMinutes:Math.ceil((s.match(/\S+/gu)?.length ?? 0)/220),
    words: s.match(/\S+/gu)?.length ?? 0, lines: s ? s.split(/\r?\n/).length : 0, characters: Array.from(s).length
  })),
  transform('text/sort-lines', 'Sort lines alphabetically', s => s.split(/\r?\n/).sort().join('\n')),
  transform('text/unique-lines', 'Remove duplicate lines', s => [...new Set(s.split(/\r?\n/))].join('\n')),
  tool('pdf/merge', 'Merge PDFs in selection order', async ({ files }) => {
    const doc = await PDFDocument.create();
    for (const file of files) {
      if (file.type==='image') {
        const image = await (file.mimeType==='image/png' ? doc.embedPng(file.data) : doc.embedJpg(Uint8Array.from(file.data)));
        doc.addPage([image.width,image.height]).drawImage(image);
        continue;
      }
      const source = await PDFDocument.load(file.data);
      for (const page of await doc.copyPages(source, source.getPageIndices())) doc.addPage(page);
    }
    return pdf(doc);
  }, [], ['pdf','image'], 'pdf', true),
  tool('pdf/extract', 'Extract or reorder pages by number, e.g. 3,1,2', async ({ data }, { pages }) => {
    const source = await PDFDocument.load(data);
    const indices=pages.split(',').flatMap(range=>pageRange(range,source.getPageCount()));
    const doc = await PDFDocument.create();
    for (const page of await doc.copyPages(source, indices)) doc.addPage(page);
    return pdf(doc);
  }, [string('pages')], 'pdf'),
  tool('pdf/split', 'Split into a ZIP by page count or ranges such as 1-3,4-6,8', async ({ data }, {every,ranges}) => {
    const source = await PDFDocument.load(data);
    if (!Number.isInteger(every)) throw Error('Use a whole number of pages');
    const count=source.getPageCount();
    const groups=ranges?.trim() ? ranges.split(',').map(range=>pageRange(range,count)) :
      Array.from({length:Math.ceil(count/every)},(_,i)=>pageRange((1+i*every)+'-'+Math.min((i+1)*every,count),count));
    const zip = new JSZip();
    for (const [i,indices] of groups.entries()) {
      const doc = await PDFDocument.create();
      for (const page of await doc.copyPages(source,indices)) doc.addPage(page);
      const label=every===1 && !ranges?.trim()?'page-':'part-';
      zip.file(label+(i+1)+'.pdf',await doc.save());
    }
    return { type:'binary',mimeType:'application/zip',data:await zip.generateAsync({type:'uint8array'}) };
  },[number('every',1,1,100000),{...string('ranges'),required:false}],'pdf','binary'),
  edit('watermark', 'Stamp text on each page', (doc, p) => {
    for (const page of doc.getPages()) page.drawText(p.text, {
      x: page.getWidth() / 5, y: page.getHeight() / 3, size: 36, rotate: degrees(30), opacity: 0.35, color: rgb(.3,.3,.3)
    });
  }, [string('text')]),
  edit('page-numbers', 'Add centered page numbers', doc =>
    doc.getPages().forEach((page, i) => page.drawText(String(i + 1), { x: page.getWidth()/2, y: 16, size: 12 }))),
  edit('crop', 'Inset the visible page box in points (content remains in the file)', (doc, { margin }) => {
    for (const page of doc.getPages()) {
      const { x, y, width, height } = page.getCropBox();
      if (Math.min(width, height) <= 2 * margin) throw Error('Margin too large');
      page.setCropBox(x + margin, y + margin, width - 2*margin, height - 2*margin);
    }
  }, [number('margin', 20, 0, 1000)])
];
