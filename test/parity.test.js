import sharp from 'sharp';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { executePipeline, getAllTools } from '../server/pipeline.js';
import { installed } from '../server/tools/media.js';
import { execFileSync } from 'node:child_process';
import JSZip from 'jszip';

const text = data => ({data,type:'text',mimeType:'text/plain'});
async function step(tool, input, params={}) {
  const multi = Array.isArray(input);
  const files = Object.fromEntries((multi ? input : [input]).map((f,i) => ['f'+i,
    {buffer:f.data,mimetype:f.mimeType ?? (f.type==='text'?'text/plain':'application/octet-stream'),originalname:f.name || 'file'+i+'.txt'}]));
  const pipeline = {steps:[{tool,id:'s',params,input:{type:multi?'multi-upload':'upload'}}]};
  return (await executePipeline(pipeline,{file:files.f0},files)).result;
}

test('PDF encryption requires the supplied password and restores the content', async () => {
  const input=await step('docs/markdown-pdf',text('# Hello'));
  const password='test-pass';
  const locked=await step('pdf/add-password',input,{password});
  await assert.rejects(PDFDocument.load(locked.data));
  await assert.rejects(step('pdf/remove-password',locked,{password:'wrong'}));
  const unlocked=await step('pdf/remove-password',locked,{password});
  assert.equal((await step('pdf/text',unlocked)).data,'Hello');
});

test('redaction rebuilds the page without source text, fields or metadata',async () => {
  const source=await PDFDocument.create();
  source.setTitle('private title');
  const page=source.addPage([200,200]);
  page.drawText('private',{x:5,y:180,size:12});
  const form=source.getForm();
  form.createTextField('name').addToPage(page,{x:10,y:40,width:100,height:15});
  const input={data:await source.save(),mimeType:'application/pdf'};
  const filled=await step('pdf/fill',input,{fields:'{"name":"Alice"}'});
  const signed=await step('pdf/sign',filled,{signature:'Alice',x:10,y:10});
  assert.match((await step('pdf/text',signed)).data,/Alice/);
  const redacted=await step('pdf/redact',signed,{width:100,height:40});
  assert.equal((await step('pdf/text',redacted)).data,'');
  assert.equal((await PDFDocument.load(redacted.data)).getTitle(),undefined);
  const images=await JSZip.loadAsync((await step('pdf/images',redacted,{scale:1})).data);
  const png={data:await images.file('page-1.png').async('nodebuffer'),mimeType:'image/png'};
  assert.equal((await step('image/color',png,{x:10,y:10})).data,'#000000');
  assert.equal((await step('image/color',png,{x:150,y:10})).data,'#ffffff');
  const word=await JSZip.loadAsync((await step('pdf/word',signed)).data);
  assert.match(await word.file('word/document.xml').async('string'),/Alice/);
});

test('shared QR, image and archive workflows',async () => {
  const qr=await step('developer/qr',text('hello'));
  assert.equal((await step('image/read-qr',qr)).data,'hello');
  const framed=await step('image/beautify',qr);
  const outlined=await step('image/annotate',framed);
  const redacted=await step('image/redact',outlined);
  assert.equal((await step('image/color',redacted)).data,'#000000');
  const zip=await step('files/zip',[text('abc'),text('def')]);
  const names=JSON.parse((await step('files/list-zip',zip)).data);
  assert.equal(names.length,2);
  assert.equal(Buffer.from((await step('files/unzip',zip,{entry:names[1]})).data).toString(),'def');
});

test('every registered tool has a unique ID and a typed output',()=>{
  for(const [key,specs] of Object.entries(getAllTools())) {
    assert.equal(new Set(specs.map(t=>t.name)).size,specs.length);
    for (const spec of specs) { assert.equal(key,spec.category); assert.ok(spec.outputType); }
  }
});

test('video join retains audio and captions burn into the output', {skip: !installed('ffmpeg') || !installed('ffprobe')}, async () => {
  const ffmpeg = args => execFileSync('ffmpeg',['-v','error',...args,'-f','matroska','pipe:1']);
  const clip = ['-f','lavfi','-i','color=size=96x96:duration=1'];
  const silent = {mimeType:'video/x-matroska', data:ffmpeg(clip)};
  const sound = {mimeType:'video/x-matroska', data:ffmpeg([...clip,'-f','lavfi','-i','sine=duration=1'])};
  const merged = await step('video/merge',[sound,silent]);
  const streams = JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json','pipe:0'],{input:merged.data})).streams;
  assert.ok(streams.some(s=>s.codec_type==='audio'));
  assert.ok(Number(streams.find(s=>s.codec_type==='video').duration)>=1.9);
  const sub = await step('video/subtitles',merged,{srt:'1\n00:00:00,000 --> 00:00:01,000\nHello\n'});
  const frame = time => execFileSync('ffmpeg',['-v','error','-i','pipe:0','-ss',time,
    '-frames:v','1','-f','rawvideo','-pix_fmt','gray','pipe:1'],{input:sub.data});
  assert.ok(frame('0.5').some(pixel=>pixel>80));
  const after = frame('1.5');
  assert.ok(after.length && after.every(pixel=>pixel<80));
});

test('Shrink video exports 480p with the selected codec and audio',{skip:!installed('ffmpeg') || !installed('ffprobe')},async()=>{
  const buffer=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=960x720:duration=0.4',
    '-f','lavfi','-i','sine=duration=0.4','-f','matroska','pipe:1'],{maxBuffer:4194304});
  const canHEVC=getAllTools().video.find(t=>t.name==='compress').params.some(p=>p.name==='codec');
  const params=canHEVC?{quality:'high',codec:'hevc'}:{quality:'high'};
  const {result}=await executePipeline({steps:[
    {id:'a',tool:'video/compress',params,input:{type:'upload'}},
    {id:'b',tool:'video/resize',params:{preset:'480p'},input:{type:'previous'}}
  ]},{file:{buffer,mimetype:'video/x-matroska'}});
  const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json','pipe:0'],{input:result.data})).streams;
  const video=streams.find(s=>s.codec_type==='video');
  assert.equal(video.height,480);
  assert.equal(video.codec_name,canHEVC?'hevc':'h264');
  assert.ok(streams.some(s=>s.codec_type==='audio'));
});

test('reference maps cover every named Mac and Windows entry',async()=>{
  const { reference }=await import('../shared/reference.js');
  assert.equal(reference.filter(r=>r.platform==='Mac').length,102);
  assert.equal(reference.filter(r=>r.platform==='Windows').length,47);
  const catalog=getAllTools();
  const optional=new Set(['docs/odt','docs/docx','docs/xlsx','docs/pptx','audio/transcribe','image/blur-faces','image/remove-background','text/translate','pdf/searchable','image/ocr','text/speech','image/gif']);
  for(const row of reference) {
    for (const id of row.ids) {
      if (id.startsWith('@') || optional.has(id) || /^(video|audio)\//.test(id) && !installed('ffmpeg')) continue;
      const [category,name]=id.split('/');
      assert.ok(catalog[category]?.find(t=>t.name===name)?.references.includes([row.platform,row.category,row.name].join(' / ')), id);
    }
  }
});

test('batch isolates input files and packs results without path components',async()=>{
  const files={ a:{originalname:'x.txt',mimetype:'text/plain',buffer:Buffer.from('one')},
    b:{originalname:'../x.txt',mimetype:'text/plain',buffer:Buffer.from('two')} };
  const run=await executePipeline({batch:true,steps:[{id:'s',tool:'text/uppercase',input:{type:'upload',fileId:'a'}}]}, {}, files);
  const zip=await JSZip.loadAsync(run.result.data);
  assert.deepEqual(await Promise.all(Object.values(zip.files).map(f=>f.async('string'))),['ONE','TWO']);
  assert.ok(Object.keys(zip.files).every(name=>!name.includes('/')));
});

test('developer tools accept geographic coordinates, v7 UUIDs and guest Wi-Fi QR codes',async()=>{
  const distance=await step('developer/coordinates',text('0,0\n0,1'));
  assert.equal(JSON.parse(distance.data)[1].totalKm,111.195);
  const uuid=await step('developer/uuid',text(''),{version:'v7'});
  assert.equal(JSON.parse((await step('developer/inspect-uuid',uuid)).data).version,7);
  const code=await step('developer/wifi-qr',text(''),{network:'guest',password:'pass;word'});
  assert.equal((await step('image/read-qr',code)).data,'WIFI:T:WPA;S:guest;P:pass\\;word;;');
});

test('editable document round trip through LibreOffice', {skip:process.env.PIPELINE_OFFICE!=='1'||!installed('soffice')},async()=>{
  const pdf=await step('docs/markdown-pdf',text('Meeting notes'));
  const word=await step('pdf/word',pdf);
  const converted=await step('docs/docx',word);
  assert.match((await step('pdf/text',converted)).data,/Meeting notes/);
});

test('macOS speech produces PCM samples', {skip:process.platform!=='darwin'},async()=>{
  const wav=await step('text/speech',text('Pipeline Tools'));
  assert.equal(wav.data.toString('ascii',8,12),'WAVE');
  assert.ok(wav.data.subarray(1000).some(byte=>byte!==0));
});

test('Apple Vision reads generated pixels', {skip:!getAllTools().image.some(t=>t.name==='vision-ocr')},async()=>{
  const data=await sharp(Buffer.from('<svg width="500" height="140"><rect width="500" height="140" fill="white"/><text x="30" y="90" font-family="Arial" font-size="70">HELLO</text></svg>')).png().toBuffer();
  const input={data,mimeType:'image/png'};
  assert.match((await step('image/vision-ocr',input)).data,/HELLO/i);
  await assert.rejects(step('image/blur-faces',input),e=>e.message.includes('No faces'));
});

test('PDF split preserves groups, order and partial final groups',async()=>{
  const source=await PDFDocument.create();
  for(const width of [101,102,103]) source.addPage([width,100]);
  const input={mimeType:'application/pdf',data:await source.save()};
  async function groups(params) {
    const zip=await JSZip.loadAsync((await step('pdf/split',input,params)).data);
    return Promise.all(Object.values(zip.files).map(async file=>{
      const pdf=await PDFDocument.load(await file.async('uint8array'));
      return pdf.getPages().map(page=>page.getWidth());
    }));
  }
  assert.deepEqual(await groups({every:2}),[[101,102],[103]]);
  assert.deepEqual(await groups({ranges:'3, 1-2'}),[[103],[101,102]]);
  await assert.rejects(groups({ranges:'1-4'}),e=>e.message.includes('Invalid page range'));
});

test('raster compression and PDF image formats',async()=>{
  const doc=await step('docs/markdown-pdf',text('Hello'));
  const result=await step('pdf/compress',doc,{mode:'jpeg'});
  assert.ok(result.data.length<=doc.data.length);
  const zip=await JSZip.loadAsync((await step('pdf/images',doc,{format:'jpg'})).data);
  assert.ok(zip.file('page-1.jpg'));
});

test('timed frame ZIP contains the requested portion and rejects invalid ranges',{skip:!installed('ffmpeg')},async()=>{
  const input={mimeType:'video/mp4',data:execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',
    'color=red:size=96x64:duration=1:rate=10','-f','lavfi','-i','color=blue:size=96x64:duration=1:rate=10',
    '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'])};
  const result=await step('video/frames',input,{start:1,end:1.6,fps:5,image:'png'});
  const zip=await JSZip.loadAsync(result.data);
  assert.equal(Object.keys(zip.files).length,3);
  for (const name of Object.keys(zip.files)) {
    const frame=sharp(await zip.file(name).async('nodebuffer'));
    const {data,info}=await frame.raw().toBuffer({resolveWithObject:true});
    assert.equal(info.width,96);
    assert.ok(data[2]>240 && data[0]<10);
  }
  await assert.rejects(step('video/frames',input,{start:1,end:0.5}),{message:/range/});
});

test('WebVTT upload shifts cues and paints only the top of the selected frames',{skip:!installed('ffmpeg')},async()=>{
  const video={mimeType:'video/mp4',data:execFileSync('ffmpeg',['-v','error','-f','lavfi','-i',
    'color=size=240x180:duration=2','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'])};
  const vtt={mimeType:'text/vtt',data:Buffer.from('WEBVTT\r\n\r\ncue1\r\n00:00.000 --> 00:00.800 align:center\r\nHello\r\n')};
  const output=await step('video/subtitle-file',[video,vtt],{position:'top',size:32,offset:1});
  const frame=time=>execFileSync('ffmpeg',['-v','error','-i','pipe:0','-ss',time,'-frames:v','1',
    '-f','rawvideo','-pix_fmt','gray','pipe:1'],{input:output.data});
  const early=frame('0.4'), late=frame('1.4');
  assert.equal(early.length,240*180);
  assert.ok(early.every(pixel=>pixel<50));
  assert.ok(late.subarray(0,240*90).some(pixel=>pixel>160));
  assert.ok(late.subarray(240*90).every(pixel=>pixel<50));
  await assert.rejects(step('video/subtitles',video,{srt:'invalid'}),{message:/timestamps/});
  await assert.rejects(step('video/subtitle-file',[video,vtt],{offset:-1}),{message:/No captions/});
});

test('Markdown preserves styled content and wraps long code across pages',async()=>{
  const md=['# Status Δ','', '**Ready** and *reviewed*', '', '- [x] проверено', '- [ ] more', '',
    '> Example', '', '| Task | Qty |', '|---|---|', '| Local | 25 |', '', '![alt](https://example.invalid/pixel)',
    '', '~~~', 'a'.repeat(150), ...Array(60).fill('  line()'), '~~~'].join('\n');
  const result=await step('docs/markdown-pdf',text(md));
  const extracted=(await step('pdf/text',result)).data;
  for(const word of ['Status','Δ','Ready','reviewed','проверено','Example','Task','Qty','Local','25','alt'])
    assert.ok(extracted.includes(word),word+' not found in '+extracted.slice(0,250));
  assert.doesNotMatch(extracted,/\*\*|example.invalid|~~~|\| Task/);
  assert.equal(extracted.match(/line\(\)/g).length,60);
  assert.match(extracted,/a{50,100}\s+a{50,100}/);
  assert.equal((await PDFDocument.load(result.data)).getPageCount(),2);
});

async function visualWord() {
  const source=await PDFDocument.create();
  const {rgb}=await import('pdf-lib');
  source.addPage([360,540]).drawRectangle({x:0,y:0,width:180,height:540,color:rgb(1,0,0)});
  source.addPage([540,360]).drawRectangle({x:270,y:0,width:270,height:360,color:rgb(0,0,1)});
  const input={mimeType:'application/pdf',data:await source.save()};
  await assert.rejects(step('pdf/word',input),{message:/OCR/});
  return step('pdf/word',input,{mode:'page images'});
}

test('Word preserves scanned pages as images in separate paper sizes',async()=>{
  const zip=await JSZip.loadAsync((await visualWord()).data);
  const xml=await zip.file('word/document.xml').async('string');
  assert.match(xml,/w:w="7200" w:h="10800"/);
  assert.match(xml,/w:w="10800" w:h="7200"/);
  assert.equal(zip.file(/^word\/media\/.*png$/).length,2);
});

test('Word image layout round trips through LibreOffice', {skip:process.env.PIPELINE_OFFICE!=='1'||!installed('soffice')},async()=>{
  const converted=await step('docs/docx',await visualWord());
  const pages=(await PDFDocument.load(converted.data)).getPages();
  assert.equal(pages.length,2);
  assert.ok(Math.abs(pages[0].getHeight()-540)<1);
  assert.ok(Math.abs(pages[1].getWidth()-540)<1);
  const {raster}=await import('../shared/documents.js');
  await raster(converted.data,1,({data,width,height},i)=>{
    const pixel=f=>[...data.slice(4*(Math.floor(width*f)+width*Math.floor(height/2)),4*(Math.floor(width*f)+width*Math.floor(height/2))+3)];
    const left=pixel(.25),right=pixel(.75);
    assert.ok((i===1?right:left).every(channel=>channel>245));
    assert.ok(i===1?left[0]>245&&left[1]<10:right[0]<10&&right[2]>245);
  });
});

const appleModels = process.platform==='darwin' && process.env.PIPELINE_TEST_APPLE_MODELS==='1';

test('Apple Speech transcribes synthesized words with subtitle times',{skip:!appleModels},async()=>{
  const wav=await step('text/speech',text('Welcome to the garden. Today we are planting tomatoes.'));
  const result=await step('audio/transcribe',wav,{format:'srt',language:'en-US'});
  assert.match(result.data,/00:00:\d\d,\d{3} --> 00:00:\d\d,\d{3}/);
  assert.match(result.data,/garden/i);
  assert.match(result.data,/tomato/i);
});

test('Apple Translation translates English to Spanish locally',{skip:!appleModels},async()=>{
  const output=await step('text/translate',text('The red apple is on the table.'),{from:'en',to:'es'});
  assert.match(output.data,/manzana/i);
  assert.match(output.data,/mesa/i);
});

test('Apple Intelligence answers from a PDF and summarizes text',{skip:!appleModels},async()=>{
  const notes=text('The garden club met on Tuesday. Members voted to plant exactly 37 apple trees near the river. The group will meet again next spring.');
  const pdf=await step('docs/markdown-pdf',notes);
  const answer=await step('text/answer',pdf,{question:'How many apple trees will the club plant? Respond with just the number.'});
  assert.match(answer.data,/37/);
  const summary=await step('text/abstract',notes,{length:'one-line'});
  assert.match(summary.data,/trees|apple/i);
});

test('subtitle translation preserves WebVTT timing, styles, identifiers and line endings',async()=>{
  const {translateCues}=await import('../server/tools/translation.js');
  const input='WEBVTT\r\n\r\nNOTE leave this\r\n\r\nSpeaker\r\n00:01.100 --> 00:03.230 align:start\r\n<i>Hello</i>\r\n World \r\n';
  const translated=await translateCues(input,async parts=>{
    assert.deepEqual(parts,['Hello','World']);
    return ['Hola','Mundo'];
  });
  assert.equal(translated,input.replace('Hello','Hola').replace('World','Mundo'));
});

test('Word translation preserves bold run, cells and non-text parts',async()=>{
  const {translateWord}=await import('../server/tools/translation.js');
  const {Document,Paragraph,TextRun,Table,TableRow,TableCell,Packer}=await import('docx');
  const bold=new Paragraph({children:[new TextRun({text:'Monday',bold:true})]});
  const row=new TableRow({children:[new TableCell({children:[new Paragraph('Tuesday')]})]});
  const doc=await Packer.toBuffer(new Document({sections:[{children:[bold,new Table({rows:[row]})]}]}));
  const result=await translateWord(doc,async parts=>parts.map(p=>p==='Monday'?'Lunes & más':'Martes'));
  const output=await JSZip.loadAsync(result);
  const xml=await output.file('word/document.xml').async('string');
  assert.match(xml,/<w:b\b.*?Lunes &amp; más.*?<w:tc>.*?Martes/);
  const original=await JSZip.loadAsync(doc);
  assert.deepEqual(await output.file('word/styles.xml').async('nodebuffer'),await original.file('word/styles.xml').async('nodebuffer'));
});

test('Apple translates subtitle cues and editable Word text',{skip:!appleModels},async()=>{
  const params={from:'en',to:'es'};
  const words='The red apple is on the table.';
  const time='00:00:01,500 --> 00:00:03,500';
  const sub=await step('text/translate-subtitles',text('1\n'+time+'\n<i>'+words+'</i>\n'),params);
  assert.ok(sub.data.includes(time));
  assert.match(sub.data,/<i>.*manzana.*mesa.*<\/i>/i);
  const doc=await step('pdf/word',await step('docs/markdown-pdf',text(words)));
  const result=await step('docs/translate-docx',doc,params);
  const zip=await JSZip.loadAsync(result.data);
  assert.match(await zip.file('word/document.xml').async('string'),/manzana.*mesa/i);
});

test('spoken audio becomes visible automatic captions and audio is retained',{skip:!appleModels},async()=>{
  const wav=await step('text/speech',text('Welcome to the garden. Today we are planting tomatoes.'));
  const data=execFileSync('ffmpeg',['-v','error','-i','pipe:0','-f','lavfi','-i','color=size=320x240:duration=8',
    '-shortest','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],{input:wav.data});
  const result=await step('video/auto-subtitles',{data,mimeType:'video/mp4'},{size:30});
  const frame=execFileSync('ffmpeg',['-v','error','-i','pipe:0','-ss','0.6','-frames:v','1','-f','rawvideo',
    '-pix_fmt','gray','pipe:1'],{input:result.data});
  assert.ok(frame.some(pixel=>pixel>100));
  const streams=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json','pipe:0'],{input:result.data})).streams;
  assert.ok(streams.some(s=>s.codec_type==='audio'));
});

test('read independent EAN-13 bars in two orientations and decode generated 2D labels',async()=>{
  // EAN-13 4006381333931 with L/G parity LGLLGG for the leading 4.
  const bits='101'+'0001101'+'0100111'+'0101111'+'0111101'+'0001001'+'0110011'+'01010'+
    '1000010'+'1000010'+'1000010'+'1110100'+'1000010'+'1100110'+'101';
  const width=(bits.length+24)*4, height=160;
  const bars=Buffer.alloc(width*height,255);
  for(let y=10;y<150;y++) for (let x=0;x<bits.length;x++)
    if (bits[x]==='1') bars.fill(0,y*width+48+x*4,y*width+52+x*4);
  for (const angle of [0,90]) {
    const data=await sharp(bars,{raw:{width,height,channels:1}}).rotate(angle).png().toBuffer();
    const result=await step('image/read-barcode',{mimeType:'image/png',data},{output:'json'});
    assert.deepEqual(JSON.parse(result.data),[{format:'EAN13',text:'4006381333931'}]);
  }
  for (const format of ['DataMatrix','Aztec','Code128','PDF417']) {
    const input=await step('developer/barcode',text('BOX-12345'),{format});
    const result=await step('image/read-barcode',input,{output:'json'});
    assert.deepEqual(JSON.parse(result.data),[{format,text:'BOX-12345'}]);
  }
});

test('Vision straightens a trapezoidal page and OCR reads its corrected contents',
  {skip:!getAllTools().image.some(t=>t.name==='scan-page')},async()=>{
    const {pagePhoto,assertPage}=await import('../scripts/page-fixture.js');
    const photo={mimeType:'image/png',data:await pagePhoto()};
    const corrected=await step('image/scan-page',photo,{mode:'grayscale'});
    await assertPage(corrected.data);
    assert.match((await step('image/vision-ocr',corrected)).data,/HELLO/i);
  });

test('Apple foreground masking preserves subjects and composites white and black backgrounds',
  {skip:!appleModels},async()=>{
    const {readFile}=await import('node:fs/promises');
    const photo={mimeType:'image/heic',data:await readFile('/Library/User Pictures/Animals/Parrot.heic')};
    const render=async background=>sharp((await step('image/remove-background',photo,{background})).data).ensureAlpha().raw().toBuffer();
    const alpha=await render('transparent');
    const outside=alpha.findIndex((v,i)=>i%4===3 && v===0)-3;
    assert.ok(outside>=0 && alpha.some((v,i)=>i%4===3 && v===255));
    for(const [bg,level] of [['white',255],['black',0]]) {
      const pixels=await render(bg);
      assert.deepEqual([...pixels.slice(outside,outside+4)],[level,level,level,255]);
    }
  });

test('keyframe copy keeps decodable frames inside a long GOP without re-encoding', {skip:!installed('ffmpeg')},async()=>{
  const clip=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=128x96:rate=10:duration=4',
    '-c:v','mpeg4','-g','100','-sc_threshold','100000','-f','matroska','pipe:1']);
  const cut=await step('video/trim',{data:clip,mimeType:'video/x-matroska'},{mode:'keyframe copy',start:1,duration:0.5});
  const decode=(input,seek)=>execFileSync('ffmpeg',['-v','error','-i','pipe:0','-ss',String(seek),
    '-map','0:v:0','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],{input});
  const frame=decode(cut.data,0);
  assert.equal(frame.length,128*96*3);
  assert.deepEqual(frame,decode(clip,1));
});
