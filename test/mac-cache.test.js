import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import cache from '../apps/mac-cache.cjs';

test('cache review measures only the selected bundle and respects cancellation and path changes',
  {skip:process.platform!=='darwin'},async t=>{
    const root=await mkdtemp(join(tmpdir(),'pipeline-cache-test-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const id='org.example.fixture';
    const path=join(root,'Library','Caches',id);
    const file=join(path,'cached.txt');
    await mkdir(path,{recursive:true});
    await writeFile(file,'cached');
    const avoid=()=>assert.fail('Should not modify this folder');
    await cache.reviewCache(root,id,async message=>{
      assert.ok(message.includes(id));
      assert.match(message,/MiB/);
      return false;
    },avoid);
    assert.equal(await readFile(file,'utf8'),'cached');
    for (const bad of ['..','com.apple.system','other/dir','org..test'])
      await assert.rejects(cache.reviewCache(root,bad,avoid,avoid),/third-party/);
    await assert.rejects(cache.reviewCache(root,id,async()=>{
      await rename(path,path+'-old');
      await mkdir(path);
      return true;
    },avoid),/changed/);
    await rename(path,path+'-new');
    await symlink(path+'-old',path);
    await assert.rejects(cache.reviewCache(root,id,avoid,avoid),/direct directory/);
    await rm(path);
    await rename(path+'-old',path);
    await cache.reviewCache(root,id,async()=>true,dir=>rename(dir,join(root,'test-trash')));
    assert.equal(await readFile(join(root,'test-trash','cached.txt'),'utf8'),'cached');
  });

test('app cleanup covers exact per-user items, moves only a confirmed choice and refuses links',
  {skip:process.platform!=='darwin'},async t=>{
    const root=await mkdtemp(join(tmpdir(),'pipeline-app-review-'));
    t.after(()=>rm(root,{recursive:true,force:true}));
    const id='org.example.fixture';
    const path=(folder,name=id)=>join(root,'Library',folder,name);
    const prefs=path('Preferences',id+'.plist');
    await mkdir(path('Preferences','.'),{recursive:true});
    await writeFile(prefs,'fixture settings');
    for (const item of [path('Application Support'),path('Logs'),path('Caches'),
        path('Saved Application State',id+'.savedState'),path('Containers'),path('Application Support',id+'.extra')]) {
      await mkdir(item,{recursive:true});
      await writeFile(join(item,'test'),'only a fixture');
    }
    const avoid=()=>assert.fail('Unexpected action');
    await cache.reviewData(root,id,items=>{
      assert.deepEqual(items.map(s=>s.split(' · ')[0]),['Cache','Preferences','Logs','Saved windows','Application support']);
      return -1;
    },avoid,avoid);
    await cache.reviewData(root,id,()=>4,message=>{
      assert.ok(message.includes(path('Application Support')));
      return false;
    },avoid);
    const destination=join(root,'fake-trash');
    await cache.reviewData(root,id,()=>1,message=>message.includes(prefs),source=>rename(source,destination));
    assert.equal(await readFile(destination,'utf8'),'fixture settings');
    for (const dir of [path('Application Support'),path('Application Support',id+'.extra'),path('Containers')])
      assert.equal(await readFile(join(dir,'test'),'utf8'),'only a fixture');
    await symlink(destination,prefs);
    await assert.rejects(cache.reviewData(root,id,avoid,avoid,avoid),/direct file/);
  });
