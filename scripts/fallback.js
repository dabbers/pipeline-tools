import assert from 'node:assert/strict';
import sharp from 'sharp';

// Simulate a desktop with no FFmpeg, ffprobe or Tesseract on PATH.
process.env.PATH='';
const { executePipeline }=await import('../server/pipeline.js');
const buffer=await sharp(Buffer.from('<svg width="400" height="110"><rect width="100%" height="100%" fill="white"/><text x="15" y="80" font-family="sans-serif" font-size="64">HELLO</text></svg>')).png().toBuffer();
const file={mimetype:'image/png',buffer};
const run=async (tool,type)=> (await executePipeline({steps:[{id:'x',tool,input:{type}}]},{file},{file})).result;
assert.equal((await run('image/ocr','upload')).data.trim(),'HELLO');
const gif=await run('image/gif','multi-upload');
assert.equal(Buffer.from(gif.data).toString('ascii',0,3),'GIF');
console.log('Local WASM media and OCR passed');
const info=await executePipeline({steps:[{id:'probe',tool:'video/info',input:{type:'upload'}}]},
  {file:{buffer:gif.data,mimetype:'video/mp4'}},{});
assert.equal(JSON.parse(info.result.data).streams[0].codec_name,'gif');
const searchable=await executePipeline({steps:[
  {id:'pdf',tool:'pdf/create',input:{type:'multi-upload'}},
  {id:'ocr',tool:'pdf/searchable',input:{type:'previous'}},
  {id:'text',tool:'pdf/text',input:{type:'previous'}}
]}, {file},{file});
assert.match(searchable.result.data,/HELLO/);
console.log('Local WASM ffprobe and searchable PDF passed');
