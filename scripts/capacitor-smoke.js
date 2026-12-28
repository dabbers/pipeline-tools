import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const [device,app]=process.argv.slice(2);
if (!device || !app) throw Error('Expected simulator UDID and path to Debug App.app');
const sim=(...args)=>execFileSync('xcrun',['simctl',...args],{encoding:'utf8'}).trim();
const id='app.pipelinetools.mobile';
sim('install',device,app);
const path=join(sim('get_app_container',device,id,'data'),'Documents','webkit-check.json');
await rm(path,{force:true});
sim('launch','--terminate-running-process',device,id,'-testLocalEngine','YES');
let report;
for (let i=0;i<180;i++) {
  await delay(500);
  try { report=await readFile(path,'utf8');break; }
  catch(error) { if (error.code!=='ENOENT') throw error; }
}
if (!report) throw Error('Timed out waiting for WKWebView fixture results');
console.log(report.slice(0,800));
const results=JSON.parse(report);
assert.equal(results.barcode,'local-label');
assert.equal(results.qr,'local iOS');
assert.equal(results.entry,Buffer.from('sample').toString('base64'));
assert.deepEqual(results.size,[480,128]);
assert.ok(results.white>235);
assert.equal(results.pdf,'Local Δ');
assert.equal(results.color,'#000000');
assert.match(results.vision,/HELLO/i);
assert.match(results.scan,/HELLO/i);
assert.match(results.gif,/^R0lGOD/);
console.log('Capacitor iOS WebKit and Vision fixtures passed');
