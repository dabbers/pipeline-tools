import { opendir, lstat, realpath, open } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

const matches=(a,b)=>a.dev===b.dev && a.ino===b.ino && a.size===b.size && a.mtimeMs===b.mtimeMs;
async function digest(path,expected) {
  const file=await open(path,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!matches(await file.stat(),expected)) throw Error('File changed');
    const hash=createHash('sha256');
    for await (const data of file.createReadStream({autoClose:false})) hash.update(data);
    if (!matches(await file.stat(),expected)) throw Error('File changed');
    return hash.digest('hex');
  } finally { await file.close(); }
}

// No directory links, hidden entries or device files. Count hard links once.
// Only hash files with a potential match, and only on explicit request.
export async function scanStorage(directory,{duplicates=false,limit=20}={}) {
  const root=await realpath(directory);
  if (!(await lstat(root)).isDirectory()) throw Error('Expected a directory');
  const stack=[root],seen=new Set(),files=[],folders=new Map(),sizes=new Map();
  let skipped=0,bytes=0,visited=0;
  while (stack.length) {
    const dir=stack.pop();
    try {
      if (await realpath(dir)!==dir) { skipped++; continue; }
      for await (const entry of await opendir(dir)) {
        if (++visited>50000) throw RangeError('Too many entries. Choose a smaller folder.');
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) { skipped++; continue; }
        const path=join(dir,entry.name);
        if (entry.isDirectory()) {stack.push(path);continue;}
        if (!entry.isFile()) {skipped++;continue;}
        let stat;
        try {stat=await lstat(path);} catch {skipped++;continue;}
        if (!stat.isFile()) {skipped++;continue;}
        if (stat.nlink>1) {
          const key=stat.dev+':'+stat.ino;
          if (seen.has(key)) { skipped++; continue; }
          seen.add(key);
        }
        const name=relative(root,path);
        const folder=relative(root,dir).split(/[\\/]/)[0] || '.';
        folders.set(folder,(folders.get(folder)??0)+stat.size);
        bytes+=stat.size;
        files.push({name,bytes:stat.size});
        if (duplicates && stat.size) {
          if (!sizes.has(stat.size)) sizes.set(stat.size,[]);
          sizes.get(stat.size).push({path,name,stat});
        }
      }
    } catch (error) {
      if (dir===root || error instanceof RangeError) throw error;
      skipped++;
    }
  }
  const largestFirst=(a,b)=>b.bytes-a.bytes || a.name.localeCompare(b.name);
  const report={bytes,files:files.length,skipped,
    largest:files.sort(largestFirst).slice(0,limit),
    folders:[...folders].map(([name,bytes])=>({name,bytes})).sort(largestFirst).slice(0,limit)};
  if (duplicates) {
    const groups=new Map();
    let unreadable=0;
    for (const candidates of sizes.values()) {
      if (candidates.length<2) continue;
      for (const {path,name,stat} of candidates) {
        try {
          if (await realpath(path)!==path) {unreadable++;continue;}
          const hash=await digest(path,stat);
          if (!groups.has(hash)) groups.set(hash,{bytes:stat.size,names:[]});
          groups.get(hash).names.push(name);
        } catch {unreadable++;}
      }
    }
    const repeated=[...groups.values()].filter(group=>group.names.length>1)
      .map(({bytes,names})=>({bytes,copies:names.length,repeatedBytes:(names.length-1)*bytes,names:names.sort().slice(0,limit)}))
      .sort((a,b)=>b.repeatedBytes-a.repeatedBytes);
    Object.assign(report,{unreadable,duplicateGroups:repeated.length,
      repeatedBytes:repeated.reduce((sum,group)=>sum+group.repeatedBytes,0),duplicates:repeated.slice(0,limit)});
  }
  return report;
}
