import { Capacitor, registerPlugin } from '@capacitor/core';
import { visionTools } from '../shared/vision.js';
import { wifi } from '../shared/developer.js';
import { mobileMedia } from "./mobile-media.js";
import { fileTools } from '../shared/files.js';
import { imageTools } from '../shared/images.js';
import { documents, mobilePDF } from '../shared/documents.js';
import { protect } from '../shared/password.js';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Buffer } from 'buffer';
import QRCode from 'qrcode';
import { TOOL_REGISTRY } from '../shared/catalog.js';
import { createEngine } from '../shared/engine.js';
import { tool, number, choice, string } from '../shared/components.js';
import { portable } from '../shared/portable.js';
import { textTools } from '../shared/text-tools.js';
import { jsonTools } from '../shared/json-tools.js';

// JPEG encoding uses the standard Buffer API.
globalThis.Buffer ??= Buffer;
const catalog = {
  json: TOOL_REGISTRY.json.filter(t => !t.name.startsWith('json-pipeline')),
  text: TOOL_REGISTRY.text.filter(t => Object.hasOwn(textTools, t.name))
};

async function render(input, { width, height, left, top, degrees, text, format = 'png', quality = 85 }) {
  const bitmap = await createImageBitmap(new Blob([input.data], { type: input.mimeType }));
  const canvas = document.createElement('canvas');
  const swap = degrees==='90' || degrees==='270';
  canvas.width = width || (swap?bitmap.height:bitmap.width);
  canvas.height = height || (swap?bitmap.width:Math.round(bitmap.height * canvas.width / bitmap.width));
  const ctx=canvas.getContext('2d');
  if (degrees) {
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.rotate(Number(degrees)*Math.PI/180);
    ctx.drawImage(bitmap,-bitmap.width/2,-bitmap.height/2);
  } else if (left!==undefined) {
    if (left+width>bitmap.width || top+height>bitmap.height) throw Error('Crop outside image');
    ctx.drawImage(bitmap,left,top,width,height,0,0,width,height);
  } else ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  if (text) {
    ctx.font='24px sans-serif';
    ctx.fillStyle='white';
    ctx.shadowColor='black';
    ctx.shadowBlur=4;
    ctx.fillText(text,10,canvas.height-10,canvas.width-20);
  }
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/' + format, quality/100));
  if (!blob) throw Error('Unable to render this image');
  return { type: 'image', mimeType: blob.type, data: new Uint8Array(await blob.arrayBuffer()) };
}

const vision = Capacitor.isPluginAvailable('PipelineVision') ? registerPlugin('PipelineVision') : null;
const apple = vision ? visionTools(async (action,data)=>{
  const result = await vision.process({action,image:Buffer.from(data).toString('base64')});
  return Buffer.from(result.data,'base64');
}) : [];

const engine = createEngine(catalog, { text: textTools, json: jsonTools }, [
  ...documents(async (...args) => protect(await (await fetch('/qpdf.wasm')).arrayBuffer(), ...args),
    async ()=>(await fetch('/DejaVuSans.ttf')).arrayBuffer()),
  ...apple, ...mobileMedia, ...mobilePDF, ...portable,
  ...fileTools(async ({data}, algorithm) => {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const digest = await crypto.subtle.digest(algorithm === 'sha256' ? 'SHA-256' : 'SHA-512', bytes);
    return Buffer.from(digest).toString('hex');
  }, ['sha256','sha512'],()=>{
    const worker=new Worker('/worker-bundle.js',{type:'module'});
    return {worker,endpoint:worker};
  }),
  ...imageTools(async input => {
    const bitmap = await createImageBitmap(new Blob([input.data], { type: input.mimeType }));
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap,0,0);
    bitmap.close();
    const {data,width,height} = ctx.getImageData(0,0,canvas.width,canvas.height);
    return {data,width,height};
  },async()=>new Uint8Array(await (await fetch('/zxing_full.wasm')).arrayBuffer())),
  wifi(async value=>({type:'image',mimeType:'image/png',data:Buffer.from((await QRCode.toDataURL(value)).split(',')[1],'base64')})),
  tool('image/compress','Compress as JPEG',(input,p)=>render(input,{...p,format:'jpeg'}),[number('quality',75,1,100)],'image'),
  tool('image/rotate','Rotate clockwise',render,[choice('degrees','90','180','270')],'image'),
  tool('image/watermark','Add a text watermark',render,[string('text')],'image'),
  tool('image/crop','Crop a rectangle',render,[number('left',0,0),number('top',0,0),number('width',100,1),number('height',100,1)],'image'),
  tool('image/resize', 'Scale proportionally to a width in pixels', render, [number('width', 1024, 1, 8192)], 'image'),
  tool('image/convert', 'Export PNG or JPEG', render, [choice('format','jpeg','png'), number('quality',85,1,100)], 'image'),
  tool('image/remove-metadata', 'Re-render pixels as PNG', render, [], 'image'),
  tool('developer/qr', 'Generate a QR code as PNG', async input => ({
    type: 'image', mimeType: 'image/png', data: Buffer.from((await QRCode.toDataURL(input.data)).split(',')[1], 'base64')
  }), [], 'text', 'image')
]);

function encode(result) {
  return result.type === 'text' ? result : { ...result, data: Buffer.from(result.data).toString('base64') };
}

window.localTools = {
  scan: vision && (async () => {
    if (!(await vision.support()).scanner) return null;
    const {pages} = await vision.scan();
    return pages.map((page,i)=>new File([Buffer.from(page,'base64')],'scan-'+(i+1)+'.jpg',{type:'image/jpeg'}));
  }),
  catalog: { categories: catalog },
  async execute(form) {
    const pipeline = JSON.parse(form.get('pipeline'));
    const validation = engine.validatePipeline(pipeline);
    if (!validation.valid) return { success: false, errors: validation.errors };
    const files = {};
    for (const [id, value] of form) {
      if (value instanceof File) files[id] = {
        buffer: Buffer.from(await value.arrayBuffer()), mimetype: value.type, originalname: value.name
      };
    }
    const input = { text: form.get('text'), file: Object.values(files)[0] };
    const { result, intermediates, timings } = await engine.executePipeline(pipeline, input, files);
    const response = { success: true, result: encode(result), timing: { steps: timings } };
    if (JSON.parse(form.get('options')).returnIntermediates) {
      response.intermediates = Object.fromEntries(Object.entries(intermediates).map(([k,v]) => [k,encode(v)]));
    }
    return response;
  },
  save: Capacitor.isNativePlatform() && (async (blob,path)=>{
    const data = Buffer.from(await blob.arrayBuffer()).toString('base64');
    const file = await Filesystem.writeFile({ path, data, directory: Directory.Cache });
    await Share.share({ files: [file.uri] });
  })
};
