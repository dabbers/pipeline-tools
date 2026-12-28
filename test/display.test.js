import test from 'node:test';
import assert from 'node:assert/strict';
import { controls, adjust } from '../apps/display.cjs';

test('monitor adjustments use the selected display, its actual range, and a verified readback',async()=>{
  for (const key of ['luminance','contrast','volume']) {
    let level=122;
    const monitor=async (selector,id,op,control,value)=>{
      assert.deepEqual([selector,id,control],['display','id=31',key]);
      if (op==='max') return '255';
      if (op==='get') return String(level);
      assert.equal(op,'set');
      level=Number(value);
    };
    assert.equal(await controls(31,key,()=>null,monitor),undefined);
    assert.equal(level,122);
    const result=await controls(31,key,({values})=>values.indexOf(135),monitor);
    assert.deepEqual(result,{actual:135,max:255});
    assert.equal(level,135);
  }
});

test('monitor adjustments abort on invalid responses, stale choices and ignored writes',async()=>{
  const select=()=>0;
  await assert.rejects(controls(2,'input',select),/Invalid display/);
  await assert.rejects(controls(2,'volume',select,()=>'-1'),/Invalid display/);
  let changed=false;
  const stale=async (prefix,id,op)=>{
    assert.notEqual(op,'set');
    return op==='max'?'100':changed?'41':'40';
  };
  await assert.rejects(controls(2,'volume',()=>{changed=true;return 0;},stale),/changed/);
  await assert.rejects(controls(2,'volume',select,(_,id,op)=>op==='max'?'100':'30'),/reports 30/);
});

test('unplugging the monitor while the menu is open never redirects the write',async()=>{
  const monitor={id:19,label:'Fixture',size:{width:1920,height:1080}};
  let connected=true;
  const ops=[];
  const screen={getAllDisplays:()=>connected?[monitor]:[{...monitor,id:20}]};
  const dialog={showMessageBox:async (_,options)=>{
    if (options.message.includes('Choose a new value')) connected=false;
    return {response:1};
  }};
  const run=async (_,id,op)=>{ops.push(op);return op==='max'?'100':'40';};
  await assert.rejects(adjust({screen,dialog},run),/disconnected/);
  assert.deepEqual(ops,['max','get']);
});
