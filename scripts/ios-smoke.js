import { pagePhoto, assertPage } from './page-fixture.js';
import { extract, raster } from '../shared/documents.js';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { PDFDocument, degrees } from 'pdf-lib';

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
  'csv | text:name\\ccity\\nPat\\c"Paris\\c France" | text.csv-json',
  'csvBack | text:[{"name":"Ada"}] | text.json-csv',
  'table | text:name\\ccity\\nAda\\cLondon | text.csv-table',
  'coordinates | text:0 0\\n0 1 | text.coordinates',
  'regex | text:AA1 BB2 | text.regex pattern=([A-Z]+)([0-9])',
  'diff | text:first | text.diff other=second',
  'uuid |  | text.uuid version=v7 > text.inspect-uuid',
  'unique |  | text.uuid count=8',
  'password |  | text.password length=48',
  'lorem |  | text.lorem paragraphs=3',
  'claims | text:eyJhbGciOiJub25lIn0.eyJzdWIiOiJ0ZXN0In0. | text.jwt-decode',
  'hex | text:🪐 | text.hex operation=encode > text.hex operation=decode',
  'unicode | text:🪐 | text.unicode',
  'link | text:https://example.org/?q=a%20b&utm_source=z#part | text.clean-link',
  'text | text:hello | text.uppercase > text.reverse',
  'qr | text:pipeline-test | text.qr-code',
  'decode | @qr | image.scan-code',
  'scan | sheet.png | image.scan-page mode=grayscale',
  'photo | input.png | image.resize width=120 > image.grayscale',
  'document | text:First,text:Second | pdf.create',
  'locked | @document | pdf.add-password password=local-fixture',
  'unlocked | @locked | pdf.remove-password password=local-fixture',
  'form | @document | pdf.add-field name=Person;top=100;left=40;width=200;height=26 > pdf.add-field kind=checkbox;name=Ready;top=150;left=40;width=24;height=24',
  'fields | @form | pdf.form-fields',
  'filled | @form | pdf.fill name=Person;value=Taylor > pdf.fill kind=checkbox;name=Ready;value=yes',
  'flattened | @filled | pdf.flatten',
  'signed | @document | pdf.sign page=2;signature=Taylor;top=210;left=100;width=160;height=48',
  'matches | rotate.pdf | pdf.redact-text term=secret',
  'cropped | rotate.pdf | pdf.crop left=12;top=14;width=100;height=80',
  'searchable | scan.pdf | pdf.searchable',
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
const rotation=await PDFDocument.create();
for (const angle of [0,90,180,270]) {
  const page=rotation.addPage([300,220]);
  page.drawText('Secret',{x:60,y:144,size:20});
  page.drawText('Visible',{x:180,y:60,size:20});
  page.setCropBox(20,20,260,180);
  page.setRotation(degrees(angle));
}
writeFileSync(join(dir,'rotate.pdf'),await rotation.save());
const scan=await PDFDocument.create();
const scanImage=await sharp(Buffer.from('<svg width="600" height="200"><rect width="100%" height="100%" fill="white"/><text x="80" y="140" font-family="Helvetica" font-size="105">HELLO</text></svg>')).png().toBuffer();
scan.addPage([300,100]).drawImage(await scan.embedPng(scanImage),{width:300,height:100,x:0,y:0});
writeFileSync(join(dir,'scan.pdf'),await scan.save());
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
assert.match(log,/PASS rejected wrong PDF password/);
assert.doesNotMatch(log,/local-fixture/);
assert.match(log,/PASS screen import and discard/);
assert.match(log,/DONE/);
assert.doesNotMatch(log,/^(FAIL|CHECK|BAD LINE)/m);
const files=name=>readdirSync(join(dir,name)).map(f=>join(dir,name,f));
const bytes=name=>readFileSync(files(name)[0]);
assert.deepEqual(JSON.parse(bytes('duplicates')),[[1,3]]);
assert.equal(JSON.parse(bytes('storage'))[0].bytes,readFileSync(join(dir,'clip.mp4')).length);
assert.deepEqual(JSON.parse(bytes('csv')),[{name:'Pat',city:'Paris, France'}]);
assert.match(bytes('csvBack').toString(),/^name\r?\nAda$/);
assert.equal(bytes('table').toString(),'| name | city |\n| --- | --- |\n| Ada | London |');
assert.equal(JSON.parse(bytes('coordinates'))[1].totalKm,111.195);
assert.deepEqual(JSON.parse(bytes('regex'))[1].groups,['BB','2']);
assert.ok(JSON.parse(bytes('diff')).some(change=>change.added && change.value==='second'));
assert.equal(JSON.parse(bytes('uuid')).version,7);
const ids=bytes('unique').toString().split('\n');
assert.equal(new Set(ids).size,8);
assert.ok(ids.every(id=>/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id)));
assert.match(bytes('password').toString(),/^[a-zA-Z0-9_-]{48}$/);
assert.equal(bytes('lorem').toString().split('\n\n').length,3);
assert.deepEqual(JSON.parse(bytes('claims')),{header:{alg:'none'},claims:{sub:'test'},verified:false});
assert.equal(bytes('hex').toString(),'🪐');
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
await assert.rejects(PDFDocument.load(bytes('locked')),/encrypted/i);
assert.match(bytes('locked').toString('latin1'),/\/AESV3/);
assert.match(await extract(bytes('unlocked')),/First[\s\S]*Second/);
assert.deepEqual(JSON.parse(bytes('fields')).map(({name,kind})=>[name,kind]),[['Person','text'],['Ready','checkbox']]);
const filled=(await PDFDocument.load(bytes('filled'))).getForm();
assert.equal(filled.getTextField('Person').getText(),'Taylor');
assert.ok(filled.getCheckBox('Ready').isChecked());
assert.equal((await PDFDocument.load(bytes('flattened'))).getForm().getFields().length,0);
await raster(bytes('flattened'),1,({data,width},page)=>{
  if (page!==1) return;
  const ink=(x,y,w,h)=>{
    let dark=0;
    for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) if(data[4*(j*width+i)]<160) dark++;
    return dark;
  };
  assert.ok(ink(43,103,175,20)>50,'Missing flattened text');
  assert.ok(ink(43,153,18,18)>10,'Missing flattened check');
});
assert.match(await extract(bytes('signed')),/Second[\s\S]*Taylor/);
assert.equal((await extract(bytes('matches'))).trim(),'');
const redactedCenters=[[70,48],[132,70],[190,132],[48,190]];
const visibleCenters=[[185,132],[48,185],[75,48],[132,75]];
await raster(bytes('matches'),1,({data,width,height},page)=>{
  const [x,y]=redactedCenters[page-1];
  const [vx,vy]=visibleCenters[page-1];
  assert.equal(width,page%2 ? 260:180);
  assert.equal(height,page%2 ? 180:260);
  let ink=0;
  for(let j=-6;j<7;j++) for(let i=-6;i<7;i++) {
    assert.ok(data[4*((y+j)*width+x+i)]<15,'Uncovered match on rotation '+(page-1)*90);
    if (data[4*((vy+j)*width+vx+i)]<160) ink++;
  }
  assert.ok(ink>5 && ink<150,'Missing or covered adjacent text on page '+page);
});
const cropBoxes=(await PDFDocument.load(bytes('cropped'))).getPages().map(page=>page.getCropBox());
assert.deepEqual(cropBoxes,[[32,106,100,80],[34,32,80,100],[168,34,100,80],[186,88,80,100]].map(([x,y,width,height])=>({x,y,width,height})));
assert.equal((await extract(await scan.save())).trim(),'');
assert.match(await extract(bytes('searchable')),/HELLO/);
let original;
await raster(await scan.save(),1,image=>{original=image.data;});
await raster(bytes('searchable'),1,({data})=>{
  assert.equal(data.length,original.length);
  const error=data.reduce((n,v,i)=>n+Math.abs(v-original[i]),0)/data.length;
  assert.ok(error<4,'Searchable layer changed visible page by '+error);
});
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
