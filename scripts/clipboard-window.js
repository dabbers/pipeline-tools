import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const work=await mkdtemp(join(tmpdir(),'pipeline-history-'));
try {
  const compile=(output,...args)=>execFileSync('xcrun',['swiftc','-parse-as-library',
    'apps/ClipboardHistory.swift',...args,'-o',output],{stdio:'inherit'});
  const checks=join(work,'test');
  compile(checks,'-DCLIPBOARD_TEST','scripts/clipboard-check.swift');
  execFileSync(checks,{stdio:'inherit'});
  const fixture=join(work,'window');
  compile(fixture,'-DPRIVATE_PASTEBOARD');
  const child=spawn(fixture,[],{timeout:12000,stdio:['pipe','pipe','inherit']});
  let output='';
  child.stdout.on('data',data=>{
    output+=data;
    if (output.includes('visible with fixture') && child.stdin.writable) child.stdin.end();
  });
  const [code]=await once(child,'exit');
  assert.equal(code,0,output || "Helper produced no output");
  assert.match(output,/visible with fixture/);
  console.log('SwiftUI history window received synthetic pasteboard data and closed on parent disconnect');
} finally {
  await rm(work,{recursive:true,force:true});
}
