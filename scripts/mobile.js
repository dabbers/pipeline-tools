import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';

await mkdir('www', { recursive: true });
await copyFile('node_modules/dejavu-fonts-ttf/ttf/DejaVuSans.ttf','www/DejaVuSans.ttf');
await copyFile('node_modules/dejavu-fonts-ttf/LICENSE','www/DejaVu-LICENSE.txt');
for (const file of ['worker-bundle.js','libarchive.wasm'])
  await copyFile('node_modules/libarchive.js/dist/'+file,'www/'+file);
for (const file of ['index.esm.browser.js','pdfium.wasm'])
  await copyFile('node_modules/@hyzyla/pdfium/dist/'+file,'www/'+file);
for (const file of ['markup.js','styles.css','app.js','workbench.js']) await copyFile('public/' + file, 'www/' + file);
await copyFile('node_modules/zxing-wasm/dist/full/zxing_full.wasm','www/zxing_full.wasm');
await copyFile('node_modules/@jspawn/qpdf-wasm/qpdf.wasm', 'www/qpdf.wasm');
await copyFile('node_modules/pako/dist/pako.min.js', 'www/pako.min.js');
const html = (await readFile('public/index.html', 'utf8'))
  .replace('<script src="/app.js"', '<script src="/mobile.js"></script><script src="/app.js"')
  .replace('id="shareBtn"', 'hidden id="shareBtn"')
  .replace('data-tab="url"', 'hidden data-tab="url"');
await writeFile('www/index.html', html);
await build({ entryPoints: ['apps/mobile.js'], bundle: true, external: ["path","crypto","fs"], minify: true, outfile: 'www/mobile.js', target: 'safari15' });

await build({ entryPoints:['node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js'], bundle:true,format:'esm', outfile:'www/media-worker.js' });
for (const ext of ['wasm','js']) {
  await copyFile('node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.'+ext,'www/ffmpeg-core.'+ext);
}
await mkdir('www/ocr',{recursive:true});
await copyFile('node_modules/tesseract.js/dist/worker.min.js','www/ocr-worker.js');
await copyFile('node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js','www/tesseract-core-lstm.wasm.js');
await copyFile('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz','www/ocr/eng.traineddata.gz');
await copyFile('node_modules/world-atlas/countries-110m.json','www/countries.json');
await copyFile('node_modules/topojson-client/dist/topojson-client.min.js','www/topojson.js');
