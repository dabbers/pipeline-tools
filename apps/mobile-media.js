import { wasmMedia } from '../shared/wasm-media.js';
import { ocrTools } from '../shared/ocr.js';

const asset = path => new URL('/'+path,location.href).href;
export const mobileMedia = [
  ...wasmMedia({ classWorkerURL:asset('media-worker.js'),coreURL:asset('ffmpeg-core.js'),wasmURL:asset('ffmpeg-core.wasm') },
    async () => (await fetch('/DejaVuSans.ttf')).arrayBuffer()),
  ...ocrTools({
    workerPath:asset('ocr-worker.js'),corePath:asset('tesseract-core-lstm.wasm.js'),
    langPath:asset('ocr'),workerBlobURL:false
  },data=>new Blob([data]))
];
