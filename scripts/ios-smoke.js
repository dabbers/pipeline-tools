import { pagePhoto, assertPage } from './page-fixture.js';
import { extract, raster } from '../shared/documents.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';

const [device,app] = process.argv.slice(2);
if (!device || !app) throw Error('Expected simulator UDID and path to Debug PipelineTools.app');
const sim = (...args)=>execFileSync('xcrun',['simctl',...args],{encoding:'utf8'}).trim();
const id = 'com.dabbers.PipelineTools';
sim('install',device,app);
const dir = mkdtempSync(join(sim('get_app_container',device,id,'data'),'Documents','fixtures-'));
console.log('Simulator fixtures',dir);
const cases = [
  'storage | input.png,clip.mp4 | file.storage',
  'duplicates | input.png,clip.mp4,input.png | file.duplicates',
  'unicode | text:🪐 | text.unicode',
  'link | text:https://example.org/?q=a%20b&utm_source=z#part | text.clean-link',
  'text | text:hello | text.uppercase > text.reverse',
  'qr | text:pipeline-test | text.qr-code',
  'decode | @qr | image.scan-code',
  'scan | sheet.png | image.scan-page mode=grayscale',
  'photo | input.png | image.resize width=120 > image.grayscale',
  'document | text:First,text:Second | pdf.create',
  'number | @document | pdf.page-numbers start=27 > pdf.watermark text=Draft',
  'hidden | @document | pdf.redact pages=2;left=30;top=30;width=175;height=70',
  'color | input.png | image.color x=1;y=2',
  'black | input.png | image.redact left=10;top=20;width=40;height=60',
  'sequence | clip.mp4 | video.frames start=0.25;end=0.75;fps=6;format=jpeg',
  'split | @document | pdf.split',
  'extract | @document | pdf.keep-pages pages=2 > pdf.extract-text',
  'zip | input.png,clip.mp4 | file.zip',
  'unpack | @zip | file.unzip',
  'sound | clip.mp4 | video.extract-audio > audio.convert format=wav',
  'frame | clip.mp4 | video.grab-frame ms=250',
  'hevc | clip.mp4 | video.compress quality=high;codec=hevc > video.resize preset=480p',
  'shrink | clip.mp4 | video.compress quality=high;codec=h264 > video.resize preset=480p',
];
writeFileSync(join(dir,'sheet.png'),await pagePhoto());
writeFileSync(join(dir,'cases'),cases.join('\n'));
await sharp({create:{width:240,height:160,channels:3,background:'red'}}).png().toFile(join(dir,'input.png'));
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=960x720:rate=24:duration=1',
  '-f','lavfi','-i','sine=duration=1','-c:v','libx264','-c:a','aac',join(dir,'clip.mp4')]);
sim('launch','--terminate-running-process',device,id,'-selfTest',join(dir,'cases'),'-selfAssets',dir,'-selfOut',dir,'-checkScreenImport','YES');
const result=join(dir,'results.txt');
for (let i=0;i<180;i++) {
  if (existsSync(result) && readFileSync(result,'utf8').includes('DONE')) break;
  await delay(500);
}
const log=readFileSync(result,'utf8');
console.log(log.split('\n').filter(line=>!line.startsWith(' ')).join('\n'));
assert.match(log,/PASS screen import and discard/);
assert.match(log,/DONE/);
assert.doesNotMatch(log,/^(FAIL|CHECK|BAD LINE)/m);
const files=name=>readdirSync(join(dir,name)).map(f=>join(dir,name,f));
const bytes=name=>readFileSync(files(name)[0]);
assert.deepEqual(JSON.parse(bytes('duplicates')),[[1,3]]);
assert.equal(JSON.parse(bytes('storage'))[0].bytes,readFileSync(join(dir,'clip.mp4')).length);
assert.equal(bytes('unicode').toString(),'🪐 U+1FA90');
assert.equal(bytes('link').toString(),'https://example.org/?q=a%20b#part');
assert.equal(bytes('text').toString(),'OLLEH');
assert.match(bytes('decode').toString(),/pipeline-test/);
await assertPage(bytes('scan'));
assert.equal((await sharp(bytes('photo')).metadata()).width,120);
assert.equal((await PDFDocument.load(bytes('document'))).getPageCount(),2);
assert.equal(files('split').length,2);
assert.equal(bytes('color').toString(),'#ff0000');
const pixels=await sharp(bytes('black')).removeAlpha().raw().toBuffer();
assert.deepEqual([...pixels.subarray(0,3)],[255,0,0]);
assert.deepEqual([...pixels.subarray(3*4810,3*4811)],[0,0,0]);
assert.equal(files('sequence').length,3);
for (const photo of files('sequence')) {
  const meta=await sharp(photo).metadata();
  assert.equal(meta.width,960);
  assert.equal(meta.format,'jpeg');
}
assert.notDeepEqual(readFileSync(files('sequence')[0]),readFileSync(files('sequence')[2]));
const stamped=await extract(bytes('number'));
for (const word of ['First','Second','27','28','Draft']) assert.ok(stamped.includes(word),stamped);
assert.equal((await extract(bytes('hidden'))).trim(),'');
await raster(bytes('hidden'),1,({data,width},page)=>{
  assert.equal(data[4*(45*width+40)],page===2?0:255);
  assert.equal(data[4*(200*width+40)],255);
});
assert.match(bytes('extract').toString(),/Second/);
assert.equal(files('unpack').length,2);
assert.equal(bytes('sound').toString('ascii',8,12),'WAVE');
assert.equal((await sharp(bytes('frame')).metadata()).height,720);
for (const [name,codec] of [['hevc','hevc'],['shrink','h264']]) {
  const file=files(name)[0];
  const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file])).streams;
  const video=streams.find(s=>s.codec_type==='video');
  assert.equal(video.height,480);
  assert.equal(video.codec_name,codec);
  assert.ok(streams.some(s=>s.codec_type==='audio'));
  execFileSync('ffmpeg',['-v','error','-xerror','-i',file,'-f','null','-']);
}
console.log('Native iOS output checks passed');
