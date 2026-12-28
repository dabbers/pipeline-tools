import { inkField, drawSignature } from './ink.js';
import { erase, eraseMatches, regions, regionsField } from './redaction.js';
import jpeg from 'jpeg-js';
import { PDFiumLibrary } from '@hyzyla/pdfium/inline';
import { PDFDocument, StandardFonts, degrees } from 'pdf-lib';
import { Document, Paragraph, Packer, ImageRun } from 'docx';
import { markdownPDF } from './markdown.js';
import { encode } from 'fast-png';
import JSZip from 'jszip';
import { tool, number, string, choice } from './components.js';

const pdf = data => ({ type: 'pdf', mimeType: 'application/pdf', data });
const save = async doc => pdf(await doc.save());
const pageNumber = number('page', 1, 1);
const box = [number('left',0,0), number('top',0,0), number('width',100,1), number('height',30,1)];

async function visit(data, fn) {
  const lib = await PDFiumLibrary.init({ disableBase64Warning: true });
  try {
    const doc = await lib.loadDocument(data);
    try {
      let index = 0;
      for (const page of doc.pages()) {
        try { await fn(page, ++index); }
        finally { page.close(); }
      }
    } finally { doc.destroy(); }
  } finally { lib.destroy(); }
}

export async function extract(data, labelPages=false) {
  const pages = [];
  await visit(data, (page,i) => pages.push((labelPages ? '[Page '+i+'] ' : '')+page.getText()));
  return pages.join('\n\n');
}

export async function raster(data, scale, fn) {
  let pixels = 0;
  await visit(data, async (page, index) => {
    const { originalWidth: w, originalHeight: h } = page.getOriginalSize();
    pixels += Math.ceil(w * scale) * Math.ceil(h * scale);
    if (pixels > 80000000) throw Error('Too many pixels. Split this PDF first.');
    const image = await page.render({ scale, render: 'bitmap', colorSpace: 'RGBA', renderFormFields: true });
    await fn(image, index, w, h, page);
  });
}

export function png({ width, height, data }) {
  return encode({ width, height, data, channels: 4 });
}

async function redact({ data }, p) {
  const out = await PDFDocument.create();
  const boxes=p.query===undefined ? regions(p.regions,p) : [];
  let applied=0;
  await raster(data, 2, async (image, index, w, h, page) => {
    if (p.query!==undefined) applied+=eraseMatches(page,image,p);
    for (const box of boxes) {
      if (box.page!==index) continue;
      erase(image,box,w,h);
      applied++;
    }
    const picture = await out.embedPng(png(image));
    out.addPage([w,h]).drawImage(picture, { x:0, y:0, width:w, height:h });
  });
  if (applied!==boxes.length && boxes.length) throw Error('Page not found');
  if (!applied) throw Error('No matches in embedded text. Use rectangles for scans.');
  return save(out);
}

async function word({data}, {mode}) {
  const sections = [];
  if (mode==='page images') {
    await raster(data,2,(image,index,w,h) => {
      if (Math.max(w,h)>1584) throw Error('Word supports pages up to 22 inches. Use editable text mode.');
      // DOCX uses twips for paper sizes and 96 dpi for drawing extents.
      const size = {width:Math.round(Math.min(w,h)*20),height:Math.round(Math.max(w,h)*20),
        orientation:w>h?'landscape':'portrait'};
      const position = {relative:'page',offset:0};
      const picture = new ImageRun({type:'png',data:png(image),
        transformation:{width:w*96/72,height:h*96/72},
        floating:{horizontalPosition:position,verticalPosition:position,behindDocument:true},
        altText:{title:'Page '+index,name:'Page '+index,description:'Rendered PDF page '+index}});
      sections.push({properties:{page:{size,margin:{top:0,bottom:0,left:0,right:0,header:0,footer:0}}},
        children:[new Paragraph({children:[picture],spacing:{after:0,before:0}})]});
    });
  } else {
    let hasText = false;
    await visit(data,page => {
      const text=page.getText();
      if (text.trim()) hasText=true;
      sections.push({children:text.split(/\r?\n/).map(line=>new Paragraph(line))});
    });
    if (!hasText) throw Error('No embedded text. Choose page images or run OCR first.');
  }
  return { type:'binary',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    data:new Uint8Array(await Packer.toArrayBuffer(new Document({sections}))) };
}

export function documents(protect,loadFont) {
  return [
    tool('pdf/compress','Losslessly repack, or rasterize pages to JPEG (loses editable and searchable text)', async ({data},p)=>{
      const doc = p.mode==='lossless' ? await PDFDocument.load(data,{updateMetadata:false}) : await PDFDocument.create();
      if (p.mode==='jpeg') {
        await raster(data,p.scale,async (image,_,w,h)=>{
          const photo=await doc.embedJpg(Uint8Array.from(jpeg.encode(image,p.quality).data));
          doc.addPage([w,h]).drawImage(photo,{width:w,height:h});
        });
      }
      const result=await save(doc);
      return result.data.length<data.length ? result : pdf(data);
    },[choice('mode','lossless','jpeg'),number('quality',72,1,100),number('scale',1.5,.25,3)],'pdf'),
    ...['add-password', 'remove-password'].map((name, index) => tool('pdf/' + name,
      index ? 'Unlock a PDF using its existing password' : 'Encrypt a PDF with a new password',
      async ({ data }, { password }) => pdf(await protect(data, password, !!index)),
      [{ ...string('password'), secret: true }], 'pdf')),
    tool('pdf/text', 'Extract embedded PDF text', async ({ data }) =>
      ({ type: 'text', data: await extract(data) }), [], 'pdf', 'text'),
    tool('pdf/images', 'Render PDF pages as images in a ZIP', async ({ data }, p) => {
      const zip = new JSZip();
      await raster(data, p.scale, (image, i) => zip.file('page-' + i + '.' + p.format, p.format==='png'?png(image):jpeg.encode(image,90).data));
      return { type: 'binary', mimeType: 'application/zip', data: await zip.generateAsync({ type: 'uint8array' }) };
    }, [number('scale', 1.5, .25, 4),choice('format','png','jpg')], 'pdf', 'binary'),
    tool('pdf/redact', 'Erase rectangles in points from the top left. Rasterizes all pages. Verify before sharing.',
      redact, [pageNumber, ...box,regionsField], 'pdf'),
    tool('pdf/redact-text','Erase every literal match in embedded text and rebuild all pages. Review scans and form values separately.',
      redact,[{...string('query'),secret:true},choice('match','ignore-case','case-sensitive')],'pdf'),
    tool('pdf/word','Create a Word document with editable text or preserve visual layout as page images',
      word,[choice('mode','editable text','page images')],'pdf','binary'),
    tool('pdf/ink','Draw a visual signature in visible page points from top left. This does not certify the document.',async ({data},p)=>{
      const doc=await PDFDocument.load(data);
      drawSignature(doc,p.strokes);
      return save(doc);
    },[{...inkField,required:true,secret:true}],'pdf'),
    tool('pdf/sign', 'Place a typed signature in points from bottom left (visual signature only)', async ({ data }, p) => {
      const doc = await PDFDocument.load(data);
      const page = doc.getPage(p.page - 1);
      const font = await doc.embedFont(StandardFonts.TimesRomanItalic);
      if (p.x + font.widthOfTextAtSize(p.signature,p.size) > page.getWidth() || p.y + p.size > page.getHeight()) {
        throw Error('Signature outside page');
      }
      page.drawText(p.signature, { x:p.x, y:p.y, font, size:p.size });
      return save(doc);
    }, [string('signature'),pageNumber,number('x',40,0),number('y',40,0),number('size',24,6,100)], 'pdf'),
    tool('pdf/fill', 'Fill named PDF fields from a JSON object and flatten the form', async ({ data }, p) => {
      const doc = await PDFDocument.load(data);
      const form = doc.getForm();
      const values = JSON.parse(p.fields);
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw Error('Expected a JSON object');
      for (const [key,value] of Object.entries(values)) {
        const field = form.getField(key);
        if (typeof value === 'boolean') value ? field.check() : field.uncheck();
        else if (field.setText) field.setText(String(value));
        else field.select(String(value));
      }
      form.flatten();
      return save(doc);
    }, [string('fields')], 'pdf'),
    tool('docs/markdown-pdf', 'Typeset Markdown with headings, lists, tables, quotes and code', async ({data}) => pdf(await markdownPDF(data,loadFont)), [], 'text', 'pdf')
  ];
}

export const mobilePDF = [
  tool('pdf/create', 'Convert JPEG and PNG images to PDF pages', async ({ files }) => {
    const doc = await PDFDocument.create();
    for (const file of files) {
      const image = await (file.mimeType === 'image/png' ? doc.embedPng(file.data) : doc.embedJpg(Uint8Array.from(file.data)));
      doc.addPage([image.width,image.height]).drawImage(image);
    }
    return save(doc);
  }, [], 'image', 'pdf', true),
  tool('pdf/rotate', 'Rotate all PDF pages clockwise', async ({ data }, p) => {
    const doc = await PDFDocument.load(data);
    for (const page of doc.getPages()) page.setRotation(degrees((page.getRotation().angle + Number(p.degrees)) % 360));
    return save(doc);
  }, [choice('degrees','90','180','270')], 'pdf'),
  tool('pdf/remove-pages', 'Delete comma-separated page numbers', async ({ data }, p) => {
    const doc = await PDFDocument.load(data);
    const pages = [...new Set(p.pages.split(',').map(Number))];
    if (pages.length >= doc.getPageCount() || pages.some(i => !Number.isInteger(i) || i < 1 || i > doc.getPageCount())) throw Error('Invalid page selection');
    for (const i of pages.sort((a,b) => b-a)) doc.removePage(i-1);
    return save(doc);
  }, [string('pages')], 'pdf')
];
