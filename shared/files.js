import JSZip from 'jszip';
import { tool, string, choice, number } from './components.js';

const types = ['text','audio','video','image','pdf','binary'];
const json = value => ({ type:'text', data: JSON.stringify(value, null, 2) });
const name = (file, i) => (file.name || 'file-' + (i + 1)).split(/[\\/]/).pop().replace(/[\x00-\x1f:]/g,'_').replace(/^\.+/,'_');
const archive = (id, label, filename, params=[]) => tool('files/' + id, label, async ({ files }, p) => {
  const zip = new JSZip();
  const used = new Set();
  files.forEach((file, i) => {
    let target = filename(file, i, p);
    while (used.has(target.toLowerCase())) target = (i+1) + '-' + target;
    used.add(target.toLowerCase());
    zip.file(target, file.data);
  });
  return { type:'binary', mimeType:'application/zip', data: await zip.generateAsync({ type:'uint8array', compression:'DEFLATE' }) };
}, params, types, 'binary', true);

export function fileTools(hash, algorithms) {
  return [
    tool('files/hash','Compute a file checksum',async (input,p) => ({ type:'text', data:await hash(input,p.algorithm) }),
      [choice('algorithm',...algorithms)],types,'text'),
    tool('files/duplicates','Group identical files by selection number',async ({ files }) => {
      const groups = new Map();
      for (const [i,file] of files.entries()) {
        const key = await hash(file,'sha256');
        if (!groups.has(key)) groups.set(key,[]);
        groups.get(key).push(i+1);
      }
      return { type:'text', data:JSON.stringify([...groups.values()].filter(g => g.length>1)) };
    },[],types,'text',true),
    tool('files/storage','Rank selected files by size in bytes',({ files }) =>
      json(files.map((file,i) => ({ name:name(file,i), bytes:file.data.byteLength ?? new TextEncoder().encode(file.data).length }))
        .sort((a,b) => b.bytes-a.bytes)), [],types,'text',true),
    archive('rename','Rename files in a ZIP. Use {name}, {n} or {date} in the template, or supply a prefix.',(file,i,p) => {
      const original=name(file,i);
      const extension=original.match(/\.[a-z0-9]+$/i)?.[0] ?? '';
      let stem=original.slice(0,original.length-extension.length);
      if (p.find) stem=stem.split(p.find).join(p.replace ?? '');
      if (p.case==='lower') stem=stem.toLowerCase();
      if (p.case==='upper') stem=stem.toUpperCase();
      if (!Number.isInteger(p.start) || !Number.isInteger(p.digits)) throw Error('Numbering requires integers');
      const fields={name:stem,n:String(p.start+i).padStart(p.digits,'0'),date:new Date().toISOString().slice(0,10)};
      const template=p.template || (p.prefix ? p.prefix+'-{n}' : '{name}');
      const target=template.replace(/\{(name|n|date)\}/g,(_,key)=>fields[key]);
      if (!target.trim() || /^[. ]|[. ]$|[\\/<>:"|?*\x00-\x1f]/.test(target) ||
          /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(target)) throw Error('Invalid output name');
      return target+extension;
    }, ['prefix','template','find','replace'].map(key=>({...string(key),required:false})).concat(
      choice('case','keep','lower','upper'),number('start',1,0,99999999),number('digits',1,1,12))),
    archive('zip','Compress selected files into a ZIP',name),
    archive('organize','Organize downloads into folders in a new ZIP',(file,i) => file.type + '/' + name(file,i)),
    tool('files/list-zip','List ZIP entries',async ({ data }) =>
      json(Object.keys((await JSZip.loadAsync(data)).files)), [], 'binary','text'),
    tool('files/unzip','Extract one ZIP entry by name to a new output',async ({ data },{ entry }) => {
      const file = (await JSZip.loadAsync(data)).file(entry);
      if (!file || file.dir) throw Error('Entry not found');
      const chunks = [];
      let size = 0;
      await new Promise((resolve,reject) => {
        const stream = file.internalStream('uint8array');
        stream.on('data',chunk => {
          size += chunk.length;
          if (size > 100 * 1024 * 1024) {
            stream.pause();
            reject(Error('Entry exceeds 100 MiB'));
          } else chunks.push(chunk);
        }).on('error',reject).on('end',resolve).resume();
      });
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length; }
      return { type:'binary', mimeType:'application/octet-stream', data:bytes };
    },[string('entry')],'binary','binary')
  ];
}
