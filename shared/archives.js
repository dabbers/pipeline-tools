import { ZipReader, ZipWriter, Uint8ArrayReader, Uint8ArrayWriter } from '@zip.js/zip.js';
import { proxy, wrap } from 'comlink/dist/esm/comlink.mjs';
import { tool, string } from './components.js';

const limit = 100 * 1024 * 1024;
const password = {...string('password'),secret:true};
const binary = data => ({type:'binary', mimeType:'application/octet-stream', data});
const names = entries => ({type:'text',data:JSON.stringify(entries,null,2)});

function checkSize(size) {
  if (!Number.isSafeInteger(size) || size<0 || size>limit) throw Error('Entry must be at most 100 MiB');
}

async function zip(data,entry,password) {
  const reader = new ZipReader(new Uint8ArrayReader(data),{useWebWorkers:false});
  try {
    const entries = await reader.getEntries();
    if (!entry) return names(entries.map(e=>e.filename));
    const matches = entries.filter(e=>e.filename===entry && !e.directory);
    if (matches.length!==1) throw Error('Expected one matching file');
    const file = matches[0];
    checkSize(file.uncompressedSize);
    if (file.encrypted && !password) throw Error('Supply the ZIP password');
    const bytes = new Uint8Array(file.uncompressedSize);
    let offset=0;
    await file.getData(new WritableStream({write(chunk){
      bytes.set(chunk,offset);
      offset+=chunk.length;
    }}),{password,checkSignature:true});
    if (offset!==bytes.length) throw Error('Incomplete ZIP entry');
    return binary(bytes);
  } finally { await reader.close(); }
}

// Talk to the libarchive worker through its flat entry API. Archive paths are
// labels only, never filesystem paths or keys on a JavaScript object.
async function otherArchive(data,entry,createWorker) {
  checkSize(data.length);
  const {worker,endpoint}=createWorker();
  let timer;
  const failure=new Promise((_,reject)=>{
    timer=setTimeout(()=>reject(Error('Archive worker timed out')),60000);
    const failed=()=>reject(Error('Archive worker failed'));
    if (worker.on) worker.on('error',failed);
    else worker.onerror=failed;
  });
  async function run() {
    const Client=wrap(endpoint);
    let ready,opened;
    const startup=new Promise(resolve=>{ready=resolve;});
    const client=await new Client(proxy(()=>{ready();}));
    await startup;
    const loaded=new Promise(resolve=>{opened=resolve;});
    await client.open(new Blob([data]),proxy(()=>{opened();}));
    await loaded;
    const entries=(await client.listFiles()).filter(e=>e.type==='FILE');
    if (!entries.length) throw Error('No readable files in archive');
    if (!entry) return names(entries.map(e=>e.path));
    const matches=entries.filter(e=>e.path===entry);
    if (matches.length!==1) throw Error('Expected one matching file');
    checkSize(matches[0].size);
    if (await client.hasEncryptedData()) throw Error('Encrypted 7z and RAR are unsupported');
    const file=await client.extractSingleFile(entry);
    if (!file?.fileData || file.fileData.length!==matches[0].size) throw Error('Incomplete archive entry');
    return binary(file.fileData);
  }
  try { return await Promise.race([failure,run()]); }
  finally { clearTimeout(timer); await worker.terminate(); }
}

export function archiveTools(createWorker,types,name) {
  const read=({data},{entry,password})=>{
    const signature=Array.from(data.subarray(0,6)).join(',');
    if (signature==='55,122,188,175,39,28' || signature==='82,97,114,33,26,7')
      return otherArchive(data,entry,createWorker);
    return zip(data,entry,password);
  };
  return [
    tool('files/list-zip','List ZIP, 7z or RAR entries',read,[],'binary','text'),
    tool('files/unzip','Extract a named ZIP, 7z or RAR file. Password for encrypted ZIP only.',
      read,[string('entry'),{...password,required:false}],'binary','binary'),
    tool('files/zip-encrypted','Encrypt selected files in an AES-256 ZIP. File names remain visible.',
      async ({files},{password})=>{
        const writer=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,password,encryptionStrength:3});
        const used=new Set();
        for(const [i,file] of files.entries()) {
          let target=name(file,i);
          while(used.has(target.toLowerCase())) target=(i+1)+'-'+target;
          used.add(target.toLowerCase());
          const data=typeof file.data==='string'?new TextEncoder().encode(file.data):file.data;
          await writer.add(target,new Uint8ArrayReader(data));
        }
        return {type:'binary',mimeType:'application/zip',data:await writer.close()};
      },[password],types,'binary',true)
  ];
}
