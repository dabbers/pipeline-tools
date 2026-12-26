import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Buffer } from 'buffer';
import QRCode from 'qrcode';
import { TOOL_REGISTRY } from '../shared/catalog.js';
import { createEngine } from '../shared/engine.js';
import { tool, number, choice } from '../shared/components.js';
import { portable } from '../shared/portable.js';
import { textTools } from '../shared/text-tools.js';
import { jsonTools } from '../shared/json-tools.js';

const catalog = {
  json: TOOL_REGISTRY.json.filter(t => !t.name.startsWith('json-pipeline')),
  text: TOOL_REGISTRY.text.filter(t => Object.hasOwn(textTools, t.name))
};

async function render(input, { width, format = 'png', quality = 85 }) {
  const bitmap = await createImageBitmap(new Blob([input.data], { type: input.mimeType }));
  const canvas = document.createElement('canvas');
  canvas.width = width || bitmap.width;
  canvas.height = Math.round(bitmap.height * canvas.width / bitmap.width);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/' + format, quality/100));
  if (!blob) throw Error('Unable to render this image');
  return { type: 'image', mimeType: blob.type, data: new Uint8Array(await blob.arrayBuffer()) };
}

const engine = createEngine(catalog, { text: textTools, json: jsonTools }, [
  ...portable,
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
  async save(blob, path) {
    const data = Buffer.from(await blob.arrayBuffer()).toString('base64');
    const file = await Filesystem.writeFile({ path, data, directory: Directory.Cache });
    await Share.share({ files: [file.uri] });
  }
};
