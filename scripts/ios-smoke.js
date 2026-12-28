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
  'photo | input.png | image.resize width=120 > image.grayscale',
  'document | text:First,text:Second | pdf.create',
  'split | @document | pdf.split',
  'extract | @document | pdf.keep-pages pages=2 > pdf.extract-text',
  'zip | input.png,clip.mp4 | file.zip',
  'unpack | @zip | file.unzip',
  'sound | clip.mp4 | video.extract-audio > audio.convert format=wav',
  'frame | clip.mp4 | video.grab-frame ms=250',
  'shrink | clip.mp4 | video.compress quality=high;codec=h264 > video.resize preset=480p',
];
writeFileSync(join(dir,'cases'),cases.join('\n'));
await sharp({create:{width:240,height:160,channels:3,background:'red'}}).png().toFile(join(dir,'input.png'));
execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=960x720:rate=24:duration=1',
  '-f','lavfi','-i','sine=duration=1','-c:v','libx264','-c:a','aac',join(dir,'clip.mp4')]);
sim('launch','--terminate-running-process',device,id,'-selfTest',join(dir,'cases'),'-selfAssets',dir,'-selfOut',dir);
const result=join(dir,'results.txt');
for (let i=0;i<180;i++) {
  if (existsSync(result) && readFileSync(result,'utf8').includes('DONE')) break;
  await delay(500);
}
const log=readFileSync(result,'utf8');
console.log(log.split('\n').filter(line=>!line.startsWith(' ')).join('\n'));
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
assert.equal((await sharp(bytes('photo')).metadata()).width,120);
assert.equal((await PDFDocument.load(bytes('document'))).getPageCount(),2);
assert.equal(files('split').length,2);
assert.match(bytes('extract').toString(),/Second/);
assert.equal(files('unpack').length,2);
assert.equal(bytes('sound').toString('ascii',8,12),'WAVE');
assert.equal((await sharp(bytes('frame')).metadata()).height,720);
const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',files('shrink')[0]])).streams;
assert.equal(streams.find(s=>s.codec_type==='video').height,480);
assert.ok(streams.some(s=>s.codec_type==='audio'));
console.log('Native iOS output checks passed');
