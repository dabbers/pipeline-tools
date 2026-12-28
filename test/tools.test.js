import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, link, mkdtemp, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { PDFDocument } from 'pdf-lib';
import JSZip from 'jszip';
import sharp from 'sharp';
import { storage, inspect, run, tools } from '../bin/local.js';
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
    env:{PIPELINE_OFFICE:process.env.PIPELINE_OFFICE ?? '0'},
    command: process.execPath, args: [resolve('bin/pipeline.js'), 'mcp', root]
  }));
  t.after(() => client.close());
  const call = (name, args) => client.callTool({ name, arguments: args });
  await writeFile(join(root,'hello.txt'),'hello');
  await writeFile(join(root,'.hidden'),'hidden');
  const files=JSON.parse((await call('list_files',{})).content[0].text);
  assert.deepEqual(files.files,[{name:'hello.txt',type:'text',bytes:5}]);
  assert.ok((await call('list_files',{folder:'..'})).isError);
  const find=async filters=>JSON.parse((await call('list_tools',filters)).content[0].text);
  const available=await find({inputType:'video',outputType:'video',multiInput:true});
  const replace=available.find(tool=>tool.id==='video/replace-audio');
  assert.deepEqual(replace.orderedInputs,[['video'],['audio']]);
  assert.ok(available.every(tool=>tool.multiInput && tool.outputType==='video'));
  assert.ok(!(await find({inputType:'audio'})).some(tool=>tool.id===replace.id));
  await writeFile(join(root,'source.mp4'),'stub video');
  await writeFile(join(root,'source.wav'),'stub audio');
  const pair={files:['source.mp4','source.wav'],steps:[{tool:replace.id}],output:'mix.mp4'};
  assert.ok(!(await call('validate_pipeline',pair)).isError);
  for (const files of [['source.wav','source.mp4'],['source.mp4'],['source.mp4','source.wav','source.wav']])
    assert.ok((await call('validate_pipeline',{...pair,files})).isError);
  if (process.env.PIPELINE_OFFICE==='1' && installed('soffice')) {
    const makeWord=await call('run_pipeline',{text:'Meeting notes',steps:[
      {tool:'docs/markdown-pdf'},{tool:'pdf/word'}],output:'notes.docx'});
    assert.ok(!makeWord.isError);
    for (const format of ['pdf','txt']) {
      const flow={files:['notes.docx'],steps:[{tool:'docs/docx',params:{format}},
        ...(format==='pdf'?[{tool:'pdf/text'}]:[]),{tool:'text/uppercase'}]};
      const types=JSON.parse((await call('validate_pipeline',flow)).content[0].text);
      assert.ok(!types.error,types.error);
      assert.equal(types.steps[0].outputType,format==='pdf'?'pdf':'text');
      const converted=await call('run_pipeline',flow);
      assert.match(JSON.parse(converted.content[0].text).data,/MEETING NOTES/);
    }
  }
  const plan={files:['hello.txt'],steps:[{tool:'text/uppercase'}],output:'result.txt'};
  assert.equal(JSON.parse((await call('validate_pipeline',plan)).content[0].text).outputType,'text');
  await assert.rejects(readFile(join(root,'result.txt')),/ENOENT/);
  assert.ok((await call('validate_pipeline',{...plan,steps:[{tool:'image/rotate'}]})).isError);
  assert.ok((await call('validate_pipeline',{...plan,batch:true,steps:[{tool:'files/zip'}]})).isError);
  assert.ok(!(await call('run_pipeline',plan)).isError);
  assert.equal(await readFile(join(root,'result.txt'),'utf8'),'HELLO');
  assert.ok((await call('validate_pipeline',plan)).isError);
  if (process.platform==='darwin' && process.env.PIPELINE_TEST_APPLE_MODELS==='1') {
    const response=await call('run_pipeline',{text:'The red apple is on the table.',steps:[
      {tool:'text/translate',params:{from:'en',to:'es'}},{tool:'text/uppercase'}
    ]});
    assert.match(JSON.parse(response.content[0].text).data,/MANZANA/);
  }
  const report=await call('run_pipeline',{text:'Private text',steps:[{tool:'docs/markdown-pdf'}],output:'report.pdf'});
  const summary=await call('inspect_file',{file:'report.pdf'});
  const details=JSON.parse(summary.content[0].text);
  assert.equal(summary.content.length,1);
  assert.doesNotMatch(summary.content[0].text,/Private text/);
  assert.equal(details.pages,1);
  assert.equal(details.sha256,JSON.parse(report.content[0].text).sha256);
  const preview=await call('inspect_file',{file:'report.pdf',preview:true});
  assert.equal(preview.content[1].type,'image');
  const jpeg=await sharp(Buffer.from(preview.content[1].data,'base64')).metadata();
  assert.equal(jpeg.height,1024);
  assert.equal(jpeg.format,'jpeg');
  assert.ok((await call('inspect_file',{file:'report.pdf',page:2})).isError);
  assert.ok((await call('inspect_file',{file:'..'})).isError);
  await writeFile(join(root,'copy.txt'),'hello');
  const scan=JSON.parse((await call('scan_storage',{duplicates:true})).content[0].text);
  assert.equal(scan.duplicateGroups,1);
  assert.deepEqual(scan.duplicates[0].names,['copy.txt','hello.txt']);
  assert.ok((await call('scan_storage',{folder:'..'})).isError);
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
    await assert.rejects(inspect({file:'link'},root),/Outside/);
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
  const params={template:'{n}_{name}',find:'o',replace:'x',case:'upper',start:8,digits:3};
  const rename={files,steps:[{tool:'files/rename',params}],output:'names.zip'};
  await run(rename,root);
  const named=await JSZip.loadAsync(await readFile(join(root,'names.zip')));
  assert.deepEqual(Object.keys(named.files),['008_XNE.txt','009_TWX.csv']);
  params.template='../{name}';
  await assert.rejects(run(rename,root),e=>e.message.includes('Invalid output name'));
  const archive = await JSZip.loadAsync(await readFile(join(root, 'batch.zip')));
  assert.deepEqual(Object.keys(archive.files), ['batch-1.txt', 'batch-2.csv']);
});

test('inspection follows display orientation and reads selected video frame pixels', {
  skip:!installed('ffmpeg') || !installed('ffprobe')
},async t=>{
  const dir=await workspace(t);
  await sharp({create:{width:160,height:120,channels:3,background:'red'}})
    .withMetadata({orientation:6}).jpeg().toFile(join(dir,'rotated.jpg'));
  const rotated=await inspect({file:'rotated.jpg',preview:true},dir);
  assert.deepEqual([rotated.width,rotated.height,rotated.preview.width,rotated.preview.height],[120,160,120,160]);
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=red:size=160x120:duration=1',
    '-f','lavfi','-i','color=blue:size=160x120:duration=1','-filter_complex',
    '[0:v][1:v]concat=n=2:v=1:a=0','clip.mp4'],{cwd:dir});
  const frame=await inspect({file:'clip.mp4',preview:true,seconds:1.4},dir);
  assert.equal(frame.streams[0].width,160);
  assert.equal(frame.seconds,2);
  const pixels=await sharp(Buffer.from(frame.preview.data,'base64')).raw().toBuffer();
  assert.ok(pixels[0]<10 && pixels[2]>240);
  await assert.rejects(inspect({file:'clip.mp4',preview:true,seconds:10},dir),/No frame/);
});

test('storage scan ranks folders, skips links and compares content before grouping',async t=>{
  const root=await workspace(t);
  await mkdir(join(root,'photos'));
  await writeFile(join(root,'photos','one'),'example');
  await writeFile(join(root,'photos','two'),'examplE');
  await writeFile(join(root,'copy'),'example');
  await writeFile(join(root,'big'),'1234567890');
  await writeFile(join(root,'.hidden'),'private');
  if (process.platform!=='win32') {
    await symlink(root,join(root,'cycle'));
    await link(join(root,'big'),join(root,'hard'));
  }
  const summary=await storage({limit:1},root);
  assert.equal(summary.bytes,31);
  assert.equal(summary.files,4);
  assert.equal(summary.largest.length,1);
  assert.deepEqual(summary.folders,[{name:'.',bytes:17}]);
  assert.equal(summary.duplicates,undefined);
  const report=await storage({duplicates:true},root);
  assert.equal(report.duplicateGroups,1);
  assert.equal(report.repeatedBytes,7);
  assert.deepEqual(report.duplicates[0].names,['copy',join('photos','one')]);
  assert.equal((await storage({folder:'photos',duplicates:true},root)).duplicateGroups,0);
});
