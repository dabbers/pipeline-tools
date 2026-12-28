import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFiumLibrary } from '@hyzyla/pdfium/inline';
import sharp from 'sharp';
import { detectType } from '../shared/engine.js';
import { inputFlags, installed, processFiles } from '../server/tools/media.js';
import { png } from '../shared/documents.js';

export const checksum = data=>createHash('sha256').update(data).digest('hex');

// Only render the requested page. Never return document text, tags, GPS or paths from metadata.
async function inspectPDF(buffer,details,{page=1,preview}) {
  const lib=await PDFiumLibrary.init({disableBase64Warning:true});
  let doc,current;
  try {
    doc=await lib.loadDocument(buffer);
    details.pages=doc.getPageCount();
    if (page>details.pages) throw Error('Page not found');
    current=doc.getPage(page-1);
    const {originalWidth:width,originalHeight:height}=current.getOriginalSize();
    Object.assign(details,{page,width,height,units:'points'});
    if (preview) {
      const scale=Math.min(2,1024/Math.max(width,height));
      if (![width,height].every(n=>Number.isFinite(n) && n*scale>=1)) throw Error('Invalid page dimensions');
      return png(await current.render({scale,render:'bitmap',colorSpace:'RGBA',renderFormFields:true}));
    }
  } finally {current?.close();doc?.destroy();lib.destroy();}
}

async function inspectMedia(data,details,{preview,seconds=0}) {
  if (!installed('ffprobe')) throw Error('Media inspection needs ffprobe');
  return processFiles({data},async (dir,[source],cmd)=>{
    const {stdout}=await cmd('ffprobe',['-v','error',...inputFlags,'-show_entries',
      'stream=codec_name,codec_type,width,height,sample_rate,channels:format=duration','-of','json',source]);
    const {streams,format}=JSON.parse(stdout);
    details.streams=streams;
    if (Number.isFinite(Number(format?.duration))) details.seconds=Number(format.duration);
    if (!preview) return;
    if (details.type!=='video' || !installed('ffmpeg')) throw Error('Frame preview needs a video and FFmpeg');
    await cmd('ffmpeg',['-nostdin','-v','error','-ss',String(seconds),...inputFlags,'-i',source,
      '-map','0:v:0','-frames:v','1','-vf','scale=1024:1024:force_original_aspect_ratio=decrease','frame.png']);
    details.frameSeconds=seconds;
    return readFile(join(dir,'frame.png')).catch(()=>{throw Error('No frame at requested time');});
  });
}

export async function inspectBytes({buffer,mimetype},options) {
  const type=detectType(mimetype);
  const details={type,mimeType:mimetype,bytes:buffer.length,sha256:checksum(buffer)};
  if (options.page!==undefined && type!=='pdf') throw Error('Page is for PDFs only');
  if (options.seconds!==undefined && (type!=='video' || !options.preview)) throw Error('Seconds is for video previews only');
  let picture;
  if (type==='image') {
    const image=sharp(buffer,{limitInputPixels:32000000});
    const meta=await image.metadata();
    const swapped=meta.orientation>=5 && meta.orientation<=8;
    Object.assign(details,{width:swapped?meta.height:meta.width,height:swapped?meta.width:meta.height,
      units:'pixels',format:meta.format});
    if (options.preview) picture=await image.rotate().resize(1024,1024,{fit:'inside',withoutEnlargement:true}).png().toBuffer();
  } else if (type==='pdf') picture=await inspectPDF(buffer,details,options);
  else if (['video','audio'].includes(type)) picture=await inspectMedia(buffer,details,options);
  else if (options.preview) throw Error('Preview requires an image, PDF or video');
  if (picture) {
    const {data,info}=await sharp(picture).jpeg({quality:86}).toBuffer({resolveWithObject:true});
    details.preview={width:info.width,height:info.height,mimeType:'image/jpeg',data:data.toString('base64')};
  }
  return details;
}
