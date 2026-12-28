// Resolve only the exact per-user cache folder. Never guess from app names or
// scan shared containers, support files, preferences, or other users' data.
const {lstat,realpath}=require('node:fs/promises');
const {join}=require('node:path');
const {execFile}=require('node:child_process');
const exec=require('node:util').promisify(execFile);

async function cacheDirectory(home,id) {
  if (!/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9_-]*){1,}$/i.test(id) || /^com\.apple(?:\.|$)/i.test(id))
    throw Error('Choose a third-party app with a valid bundle identifier.');
  const path=join(await realpath(home),'Library','Caches',id);
  const stat=await lstat(path).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isDirectory() || await realpath(path)!==path)
    throw Error('Cache path is not a direct directory.');
  return {path,dev:stat.dev,ino:stat.ino};
}

async function reviewCache(home,id,confirm,trash) {
  const item=await cacheDirectory(home,id);
  if (!item) return 'No dedicated cache directory found for '+id+'.';
  const {stdout}=await exec('/usr/bin/du',['-sk',item.path],{timeout:30000});
  const size=Number.parseInt(stdout,10);
  if (!Number.isSafeInteger(size) || size<0) throw Error('Could not measure cache.');
  if (!await confirm('Quit the app before continuing. Move only this cache folder to Trash?\n\n'+
    item.path+'\n'+(size/1024).toFixed(1)+' MiB on disk\n\nThe app may need to rebuild cached data.')) return;
  const current=await cacheDirectory(home,id);
  if (!current || current.dev!==item.dev || current.ino!==item.ino) throw Error('Cache directory changed. Select the app again.');
  await trash(item.path);
  return 'Moved '+item.path+' to Trash.';
}

module.exports={reviewCache};
