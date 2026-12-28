import nodeEndpoint from 'comlink/dist/esm/node-adapter.mjs';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { wasmMedia } from '../../shared/wasm-media.js';
import { ocrTools } from '../../shared/ocr.js';
import { fileURLToPath } from 'node:url';
import { wifi } from '../../shared/developer.js';
import { languageWorkflows } from './translation.js';
import { nativeTools } from "./native.js";
import { Worker } from 'node:worker_threads';
import { documents } from '../../shared/documents.js';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import QRCode from 'qrcode';
import { fileTools } from '../../shared/files.js';
import { imageTools } from '../../shared/images.js';
import { tool, number, string, choice } from '../../shared/components.js';
import { portable } from '../../shared/portable.js';
import { mediaTools, optional, installed } from './media.js';


const hash = (file, algorithm = 'sha256') => createHash(algorithm).update(file.data).digest('hex');
const png = async data => ({ type: 'image', mimeType: 'image/png', data: await data });

const filters = installed('ffmpeg') ? spawnSync('ffmpeg',['-hide_banner','-filters'],
  {encoding:'utf8',timeout:5000}).stdout || '' : '';
const hasSubtitles = /\ssubtitles\s+V->V/.test(filters);
const hasFlite = /\sflite\s+\|->A/.test(filters);

export const extensions = [
  ...nativeTools,
  ...documents((...workerData) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./password-worker.js', import.meta.url), { workerData, execArgv: [], stdout:true, stderr:true });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => reject(Error('PDF operation failed')));
  }),()=>readFile(new URL(import.meta.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf')))),
  ...portable, ...optional,
  ...(installed('ffmpeg') ? mediaTools.filter(t =>
    (!['subtitles','subtitle-file'].includes(t.name) || hasSubtitles) &&
    (t.name !== 'speech' || (hasFlite && process.platform !== 'darwin')) &&
    (t.category !== 'video' || t.name !== 'merge' || installed('ffprobe'))) : []),
  ...(!installed('tesseract') ? ocrTools({
    langPath:fileURLToPath(new URL('4.0.0_best_int/',import.meta.resolve('@tesseract.js-data/eng'))),
    cacheMethod:'none'
  }, data=>Buffer.from(data)) : []),
  wifi(value=>png(QRCode.toBuffer(value))),
  tool('developer/qr', 'Generate a QR code as PNG', input => png(QRCode.toBuffer(String(input.data))), [], 'text', 'image'),
  ...fileTools(hash,['sha256','sha512','md5'],()=>{
    const worker=new Worker(new URL(import.meta.resolve('libarchive.js/dist/worker-bundle-node.mjs')),
      {execArgv:[],stdout:true,stderr:true});
    return {worker,endpoint:nodeEndpoint(worker)};
  }),
  ...imageTools(async input => {
    const { data, info } = await sharp(input.data,{limitInputPixels:32000000}).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({resolveWithObject:true});
    return { data, width:info.width, height:info.height };
  },()=>readFile(new URL(import.meta.resolve('zxing-wasm/full/zxing_full.wasm')))),
  tool('image/remove-metadata', 'Apply orientation and strip metadata', input => png(sharp(input.data).rotate().png().toBuffer()), [], 'image'),
  tool('image/blur', 'Apply Gaussian blur', (input, p) => png(sharp(input.data).blur(p.sigma).png().toBuffer()), [number('sigma', 5, .3, 100)], 'image'),
  tool('image/watermark', 'Add a text watermark at bottom right', (input, p) => {
    const text = p.text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    return png(sharp(input.data).composite([{ input: { text: { text, font: 'sans 24', rgba: true } }, gravity: 'southeast' }]).png().toBuffer());
  }, [string('text')], 'image')
];

// Fill only missing slots, so native and WASM builds expose the same IDs.
if (!hasSubtitles || !installed('ffprobe')) {
  for (const component of wasmMedia({},()=>readFile(new URL(import.meta.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'))))) {
    if (installed('ffmpeg') && !(component.category==='video' && ['merge','info','subtitles','subtitle-file'].includes(component.name))) continue;
    if (!extensions.some(t=>t.category===component.category && t.name===component.name)) extensions.push(component);
  }
}

extensions.push(...languageWorkflows(extensions));
