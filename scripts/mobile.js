import { build } from 'esbuild';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';

await mkdir('www', { recursive: true });
for (const file of ['styles.css','app.js']) await copyFile('public/' + file, 'www/' + file);
await copyFile('node_modules/pako/dist/pako.min.js', 'www/pako.min.js');
const html = (await readFile('public/index.html', 'utf8'))
  .replace('<script src="/app.js"', '<script src="/mobile.js"></script><script src="/app.js"')
  .replace('id="shareBtn"', 'hidden id="shareBtn"')
  .replace('data-tab="url"', 'hidden data-tab="url"');
await writeFile('www/index.html', html);
await build({ entryPoints: ['apps/mobile.js'], bundle: true, minify: true, outfile: 'www/mobile.js', target: 'safari15' });
