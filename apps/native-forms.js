// A fresh JavaScriptCore context per action. No network, filesystem or UI bridge.
import { forms } from '../shared/forms.js';
import { parameters } from '../shared/components.js';
import { encodeToBase64 } from 'pdf-lib/es/utils/base64.js';

// pdf-lib yields between groups of PDF objects. JavaScriptCore has a promise
// queue but no browser timer API.
globalThis.setTimeout = fn => Promise.resolve().then(fn);
async function perform(data,action,values) {
  const spec=forms.find(t=>t.name===action);
  const p={};
  for (const field of spec.params) {
    const value=values[field.name];
    if (value!==undefined && value!=='') p[field.name]=field.type==='number'?Number(value):value;
  }
  const result=await spec.run({data},parameters(spec,p));
  return result.type==='text'?result.data:encodeToBase64(result.data);
}

globalThis.processForm = (...args) => {
  perform(...args).then(output=>{globalThis.output=output;},error=>{globalThis.failure=error.message;});
};
