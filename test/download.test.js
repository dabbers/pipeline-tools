import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import download from '../apps/video-download.cjs';

const url=new URL('https://fixture.invalid/clip');
const session=response=>({
  webRequest:{onBeforeRequest(filter){
    filter({url:'http://fixture.invalid/'},decision=>assert.equal(decision.cancel,true));
  }},
  fetch:async (href,options)=>{
    assert.equal(href,url.href);
    assert.equal(options.credentials,'omit');
    return response;
  }
});

test('direct video refuses partial, oversize and empty downloads and handles cancellation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pipeline-link-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const output=join(dir,'result');
  const headers={'Content-Type':'video/webm'};
  const fail=()=>assert.fail('Must not open save dialog');
  await assert.rejects(download(session(),new URL('file:///'),dir,fail),/HTTPS/);
  await assert.rejects(download(session(new Response('x',{headers,status:206})),url,dir,fail),/direct HTTPS/);
  await assert.rejects(download(session(new Response('x',{headers:{...headers,'Content-Length':'530000000'}})),url,dir,fail),/500 MiB/);
  await download(session(new Response('x',{headers})),url,dir,()=>undefined);
  await assert.rejects(download(session(new Response('',{headers})),url,dir,()=>output),/empty/);
  await assert.rejects(readFile(output),/ENOENT/);
});

test('link downloads stream chunks without overwriting existing files',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'pipeline-stream-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const output=join(dir,'result');
  await writeFile(output,'original');
  const response=new Response(new ReadableStream({start(controller){
    controller.enqueue(Uint8Array.of(1,2));
    controller.enqueue(Uint8Array.of(3,4));
    controller.close();
  }}),{headers:{'Content-Type':'video/webm; codecs=vp9'}});
  await assert.rejects(download(session(response),url,dir,name=>{
    assert.equal(name,'video.webm');
    return output;
  }),/EEXIST/);
  assert.deepEqual([...await readFile(join(dir,'download'))],[1,2,3,4]);
  assert.equal(await readFile(output,'utf8'),'original');
});
