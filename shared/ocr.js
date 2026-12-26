import { createWorker } from 'tesseract.js';
import { PDFDocument } from 'pdf-lib';
import { raster, png } from './documents.js';
import { tool } from './components.js';

export function ocrTools(options, encode) {
  async function recognize(input, searchable) {
    const worker = await createWorker('eng',1,options);
    try {
      if (!searchable) {
        const {data} = await worker.recognize(encode(input.data));
        return {type:'text',data:data.text};
      }
      const doc = await PDFDocument.create();
      await worker.setParameters({user_defined_dpi:'144'});
      await raster(input.data,2,async image=>{
        const result = await worker.recognize(encode(png(image)),{},{pdf:true});
        const page = await PDFDocument.load(result.data.pdf);
        doc.addPage((await doc.copyPages(page,[0]))[0]);
      });
      return {type:'pdf',mimeType:'application/pdf',data:await doc.save()};
    } finally { await worker.terminate(); }
  }
  return [
    tool('image/ocr','Extract English text on device',input=>recognize(input,false),[],'image','text'),
    tool('pdf/searchable','Make scanned pages searchable with English OCR',input=>recognize(input,true),[],'pdf')
  ];
}
