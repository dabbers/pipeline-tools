// Consider exact bundle identifiers only. Never guess from app names or
// traverse containers, shared groups, application aliases or other users' data.
const {lstat,realpath}=require('node:fs/promises');
const {join}=require('node:path');
const {execFile}=require('node:child_process');
const exec=require('node:util').promisify(execFile);

const locations=[
  {label:'Cache',folder:'Caches'},
  {label:'Preferences',folder:'Preferences',suffix:'.plist',file:true},
  {label:'Logs',folder:'Logs'},
  {label:'Saved windows',folder:'Saved Application State',suffix:'.savedState'},
  {label:'Application support',folder:'Application Support'}
];

async function resolveItem(home,id,location) {
  if (!/^[a-z0-9][a-z0-9-]*(?:\.[a-z0-9][a-z0-9_-]*){1,}$/i.test(id) || /^com\.apple(?:\.|$)/i.test(id))
    throw Error('Choose a third-party app with a valid bundle identifier.');
  const path=join(await realpath(home),'Library',location.folder,id+(location.suffix || ''));
  const stat=await lstat(path).catch(error=>{
    if (error.code==='ENOENT') return null;
    throw error;
  });
  if (!stat) return null;
  if ((location.file ? !stat.isFile() || stat.nlink!==1 : !stat.isDirectory()) || await realpath(path)!==path)
    throw Error(location.label+' path is not a direct '+(location.file?'file.':'directory.'));
  return {path,dev:stat.dev,ino:stat.ino,mtime:stat.mtimeMs};
}

async function measure(path) {
  const {stdout}=await exec('/usr/bin/du',['-sk',path],{timeout:30000});
  const size=Number.parseInt(stdout,10);
  if (!Number.isSafeInteger(size) || size<0) throw Error('Could not measure app data.');
  return (size/1024).toFixed(1)+' MiB on disk';
}

async function review(home,id,locations,choose,confirm,trash) {
  const found=[];
  for (const location of locations) {
    const item=await resolveItem(home,id,location);
    if (item) found.push({...item,location,size:await measure(item.path)});
  }
  if (!found.length) return 'No matching '+(locations.length===1?'cache':'app data')+' found for '+id+'.';
  const index=await choose(found.map(({location,size})=>location.label+' · '+size));
  if (index===-1) return;
  const item=found[index];
  if (!item) throw Error('Invalid selection.');
  const {location,path}=item;
  const detail=location.folder==='Caches'?'The app may need to rebuild cached data.':
    'This can remove settings, saved work or other personal data. Verify the path and keep a backup.';
  if (!await confirm('Quit the app before continuing. Move only this item to Trash?\n\n'+
    path+'\n'+item.size+'\n\n'+detail)) return;
  const current=await resolveItem(home,id,location);
  if (!current || current.path!==path || current.dev!==item.dev || current.ino!==item.ino || current.mtime!==item.mtime)
    throw Error(location.label+' changed. Select the app again.');
  await trash(path);
  return 'Moved '+path+' to Trash.';
}

module.exports={
  reviewCache:(home,id,confirm,trash)=>review(home,id,locations.slice(0,1),()=>0,confirm,trash),
  reviewData:(home,id,choose,confirm,trash)=>review(home,id,locations,choose,confirm,trash)
};
