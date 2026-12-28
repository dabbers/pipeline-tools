// A fresh JavaScriptCore context per action. No network, filesystem or UI bridge.
import { developer } from '../shared/developer.js';
import { Buffer } from 'buffer';
import { forms } from '../shared/forms.js';
import { parameters } from '../shared/components.js';
import { encodeToBase64 } from 'pdf-lib/es/utils/base64.js';

// pdf-lib yields between groups of PDF objects. JavaScriptCore has a promise
// queue but no browser timer API.
globalThis.setTimeout = fn => Promise.resolve().then(fn);
globalThis.atob = value => Buffer.from(value,'base64').toString('latin1');
globalThis.TextDecoder = class { decode(bytes) {return Buffer.from(bytes).toString('utf8');} };
globalThis.crypto = {getRandomValues(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length>65536) throw Error('Invalid randomness request');
  const random=Buffer.from(nativeRandom(bytes.length),'base64');
  if (random.length!==bytes.length) throw Error('Randomness unavailable');
  bytes.set(random);
  return bytes;
}};
async function perform(data,action,values) {
  const spec=[...forms,...developer].find(t=>t.category+'/'+t.name===action);
  if (!spec) throw Error('Unknown local component');
  const p={};
  for (const field of spec.params) {
    const value=values[field.name];
    if (value!==undefined && value!=='') p[field.name]=field.type==='number'?Number(value):value;
  }
  const result=await spec.run({data},parameters(spec,p));
  return result.type==='text'?result.data:encodeToBase64(result.data);
}

globalThis.runComponent = (...args) => {
  perform(...args).then(output=>{globalThis.output=output;},error=>{globalThis.failure=error.message;});
};
