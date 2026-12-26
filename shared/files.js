import JSZip from 'jszip';
import { tool, string, choice } from './components.js';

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
    archive('rename','Batch rename files in a ZIP',(file,i,p) => {
      if (!/^[\w -]+$/.test(p.prefix)) throw Error('Use letters, digits, spaces, underscores or hyphens');
      return p.prefix + '-' + (i+1) + (name(file,i).match(/\.[a-z0-9]+$/i)?.[0] ?? '');
    }, [string('prefix')]),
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
