import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import clipboard from '../apps/clipboard.cjs';

test('clipboard shortcut and helper exist only for a confirmed foreground session',async()=>{
  const children=[];
  let enabled=false, trigger, approve;
  const session=clipboard({
    confirm:()=>approve ?? enabled,
    info:assert.fail,
    launch(){
      const child=Object.assign(new EventEmitter(),{stdin:new PassThrough()});
      children.push(child);
      return child;
    },
    globalShortcut:{
      register(key,fn){assert.equal(key,'Control+Alt+V');trigger=fn;return true;},
      unregister(){trigger=undefined;}
    }
  });
  await session.open();
  assert.equal(children.length,0);
  enabled=true;
  await session.open();
  trigger();
  assert.equal(children[0].stdin.read().toString(),'show\n');
  await session.open();
  assert.equal(children.length,1);
  assert.equal(children[0].stdin.read().toString(),'show\n');
  session.stop();
  assert.equal(trigger,undefined);
  assert.ok(children[0].stdin.writableEnded);
  await session.open();
  children[0].emit('exit');
  assert.ok(trigger);
  children[1].emit('exit');
  assert.equal(trigger,undefined);
  let resolve;
  approve=new Promise(done=>{resolve=done;});
  const waiting=session.open();
  session.stop();
  resolve(true);
  await waiting;
  assert.equal(children.length,2);
});
