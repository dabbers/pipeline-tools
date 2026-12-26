// Exercise each Windows file tool through the same adapter used by MCP.
// Fixtures are generated locally and the working directory is disposable.
import { mkdtemp, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { run } from '../bin/local.js';
import { reference } from '../shared/reference.js';

const dir = await mkdtemp(join(tmpdir(),'windows-catalog-'));
const steps = (tool,params={})=>[{tool,params}];
const password = 'test only';
const options = {
  'video/resize':{width:128},'video/trim':{duration:0.5},'audio/trim':{duration:0.5},
  'video/crop':{width:64,height:64},'pdf/remove-pages':{pages:'1'},'pdf/add-password':{password},
  'pdf/remove-password':{password},'pdf/watermark':{text:'Sample'},'image/resize':{width:200},
  'image/convert':{format:'jpeg'},'image/rotate':{degrees:90},'image/crop':{left:0,top:0,width:100,height:100}
};

try {
  const png = await sharp(Buffer.from('<svg width="400" height="120"><rect width="400" height="120" fill="white"/><text x="20" y="80" font-family="sans-serif" font-size="62">HELLO</text></svg>')).png().toBuffer();
  await writeFile(join(dir,'image.png'),png);
  const ffmpeg = args=>execFileSync('ffmpeg',['-v','error',...args],{cwd:dir});
  ffmpeg(['-f','lavfi','-i','color=size=160x120:duration=1','-f','lavfi','-i','sine=duration=1','clip.mp4']);
  ffmpeg(['-i','clip.mp4','-vn','sound.wav']);
  await run({text:'Sample',steps:steps('docs/markdown-pdf'),output:'one.pdf'},dir);
  await run({files:['one.pdf','one.pdf'],steps:steps('pdf/merge'),output:'two.pdf'},dir);
  await run({files:['two.pdf'],steps:steps('pdf/add-password',{password}),output:'locked.pdf'},dir);
  const filesByCategory={Video:'clip.mp4',Audio:'sound.wav',Images:'image.png',PDF:'two.pdf'};
  const failed=[];
  let count=0;
  for(const row of reference.filter(r=>r.platform==='Windows' && !r.ids[0].startsWith('@'))) {
    for(const id of row.ids) {
      const filename = id==='pdf/create'?'image.png':id==='pdf/remove-password'?'locked.pdf':filesByCategory[row.category];
      const output='sample-'+(++count);
      const input=filename ? {files: id.endsWith('/merge') || id==='image/gif' ? [filename, filename]:[filename]} :
        {text:id==='text/base64-decode'?'YWJj':'{"test":"value"}'};
      try {
        const result=await run({...input,steps:steps(id,options[id]),output},dir);
        assert.ok((await stat(join(dir,output))).size>0);
        if (result.type==='audio'||result.type==='video') execFileSync('ffprobe',['-v','error',output],{cwd:dir});
      } catch(error) { failed.push([id,error.message]); }
    }
  }
  assert.deepEqual(failed,[]);
  console.log('Passed',count,'operations across 46 Windows entries. Desktop link downloads require user interaction.');
} finally { await rm(dir,{recursive:true,force:true}); }
