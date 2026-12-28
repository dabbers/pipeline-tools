import test from 'node:test';
import assert from 'node:assert/strict';
import { executePipeline } from '../server/pipeline.js';

const run=async (tool,buffer,params)=>{
  const file={buffer,originalname:'note.txt',mimetype:'application/octet-stream'};
  const type=tool==='files/zip-encrypted'?'multi-upload':'upload';
  return (await executePipeline({steps:[{tool,params,input:{type},id:'test'}]},{file},{file})).result.data;
};
test('AES ZIP keeps content private and rejects wrong credentials',async()=>{
  const original=Buffer.from('A local document with private text');
  const password='example';
  const zip=await run('files/zip-encrypted',original,{password});
  assert.ok(!Buffer.from(zip).includes(original));
  assert.deepEqual(JSON.parse(await run('files/list-zip',zip)),['note.txt']);
  const entry='note.txt';
  await assert.rejects(run('files/unzip',zip,{entry,password:'incorrect'}));
  assert.deepEqual(Buffer.from(await run('files/unzip',zip,{entry,password})),original);
});
// Created independently with bsdtar --format 7zip.
import fixtures from './archives.json' with {type:'json'};
for (const [format,base64] of Object.entries(fixtures)) {
  test('list and extract '+format+' in a disposable worker',async()=>{
    const archive=Buffer.from(base64,'base64');
    assert.deepEqual(JSON.parse(await run('files/list-zip',archive)),['probe.txt']);
    const data=await run('files/unzip',archive,{entry:'probe.txt'});
    assert.equal(Buffer.from(data).toString(),'Example\n');
  });
}
