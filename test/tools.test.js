import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import sharp from 'sharp';
import { run, tools } from '../bin/local.js';
import { installed } from '../server/tools/media.js';
import { execFileSync } from 'node:child_process';

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('catalog has unique IDs and validates options', async () => {
  assert.equal(new Set(tools.map(t => t.id)).size, tools.length);
  await assert.rejects(run({ steps: [{ tool: 'text/hash', params: { algorithm: 'oops' } }] }, '.'));
  await assert.rejects(run({ steps: [{ tool: 'json/json-pipeline' }] }, '.'));
});

test('MCP discovery and chained execution via stdio', async t => {
  const root = await workspace(t);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [resolve('bin/pipeline.js'), 'mcp', root]
  }));
  t.after(() => client.close());
  const call = (name, args) => client.callTool({ name, arguments: args });
  assert.equal((await client.listTools()).tools.length, 2);
  const list = await call('list_tools', { query: 'csv-json' });
  assert.match(list.content[0].text, /developer\/csv-json/);
  const result = await call('run_pipeline', {
    text: 'hello', steps: [{ tool: 'text/uppercase' }, { tool: 'text/reverse' }]
  });
  assert.equal(JSON.parse(result.content[0].text).data, 'OLLEH');
  assert.equal((await call('run_pipeline', { steps: [{ tool: 'text/hash' }], output: '../x' })).isError, true);
});

test('local files stay inside the configured directory and originals survive', async t => {
  const root = await workspace(t);
  const outside = await workspace(t);
  await writeFile(join(outside, 'data'), 'private');
  await writeFile(join(root, 'source.txt'), 'hello');
  const steps = [{ tool: 'text/uppercase' }];
  const files = ['source.txt'];
  await assert.rejects(run({ steps, files, output: files[0] }, root), /EEXIST/);
  await assert.rejects(run({ steps, files, output: '../target' }, root));
  if (process.platform !== 'win32') {
    await symlink(join(outside, 'data'), join(root, 'link'));
    await assert.rejects(run({ steps, files: ['link'] }, root), /Outside/);
  }
  assert.equal((await run({ steps, files }, root)).data, 'HELLO');
});

test('PDF merge, number and split preserve pages', async t => {
  const root = await workspace(t);
  const doc = await PDFDocument.create();
  doc.addPage();
  await writeFile(join(root, 'one.pdf'), await doc.save());
  await run({ files: ['one.pdf','one.pdf'], steps: [
    { tool: 'pdf/merge' }, { tool: 'pdf/page-numbers' }, { tool: 'pdf/split' }
  ], output: 'pages.zip' }, root);
  const archive = await JSZip.loadAsync(await readFile(join(root, 'pages.zip')));
  assert.equal(Object.keys(archive.files).length, 2);
});

test('QR and image pipeline outputs a real PNG', async t => {
  const root = await workspace(t);
  await run({ text: 'testing', steps: [{ tool: 'developer/qr' }, { tool: 'image/remove-metadata' }], output: 'code.png' }, root);
  assert.equal((await sharp(join(root,'code.png')).metadata()).format, 'png');
});

test('audio and video conversions', { skip: !installed('ffmpeg') }, async t => {
  const root = await workspace(t);
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=size=64x64:duration=1','-f','lavfi','-i','sine=duration=1',join(root,'clip.mp4')]);
  await run({ files: ['clip.mp4'], steps: [{ tool: 'video/rotate' }, { tool: 'video/extract-audio' },
    { tool: 'audio/normalize' }, { tool: 'audio/convert', params: { format: 'wav' } }], output: 'sound.wav' }, root);
  assert.equal((await readFile(join(root,'sound.wav'))).toString('ascii',0,4), 'RIFF');
});

test('agent text cannot be interpreted as a native image path', async () => {
  await assert.rejects(run({ text: 'public/stacked_layers2.png', steps: [{ tool: 'image/dimensions' }] }, '.'),
    error => error.message.includes('cannot accept text'));
});

test('batch rename keeps original extensions and duplicate order', async t => {
  const root = await workspace(t);
  await writeFile(join(root, 'one.txt'), 'same');
  await writeFile(join(root, 'two.csv'), 'same');
  const files = ['one.txt', 'two.csv'];
  const duplicates = await run({ files, steps: [{ tool: 'files/duplicates' }] }, root);
  assert.deepEqual(JSON.parse(duplicates.data), [[1,2]]);
  await run({ files, steps: [{ tool: 'files/rename', params: { prefix: 'batch' } }], output: 'batch.zip' }, root);
  const archive = await JSZip.loadAsync(await readFile(join(root, 'batch.zip')));
  assert.deepEqual(Object.keys(archive.files), ['batch-1.txt', 'batch-2.csv']);
});
