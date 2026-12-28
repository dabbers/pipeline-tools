import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { tool } from '../../shared/components.js';
import { captions } from '../../shared/captions.js';

const docx='application/vnd.openxmlformats-officedocument.wordprocessingml.document';

// Send only text fragments to the local translation engine. Identifiers,
// timestamps, inline tags and paragraph/run formatting never enter the model.
async function translateParts(parts,translate) {
  const unique=[...new Set(parts.map(part=>part.trim()).filter(Boolean))];
  if (!unique.length) throw Error('No text to translate');
  if (unique.length>5000 || unique.join('').length>250000) throw Error('Split the document into smaller sections');
  const result=await translate(unique);
  if (!Array.isArray(result) || result.length!==unique.length || result.some(s=>typeof s!=='string' || !s.trim()))
    throw Error('Incomplete translation');
  const lookup=new Map(unique.map((s,i)=>[s,result[i].trim()]));
  return parts.map(part=>part.replace(/^(\s*)([\s\S]*?)(\s*)$/,(_,left,text,right)=>left+(lookup.get(text)??text)+right));
}

export async function translateCues(data,translate) {
  const text=typeof data==='string'?data:new TextDecoder('utf-8',{fatal:true}).decode(data);
  captions(text,0);
  const lines=text.split(/(\r\n|\r|\n)/);
  const parts=[],fragments=[];
  let active=false;
  for (let i=0;i<lines.length;i+=2) {
    if (!lines[i].trim()) {active=false; continue;}
    if (/^\s*\d[\d:.,]+\s+-->/.test(lines[i])) {active=true;continue;}
    if (!active) continue;
    const chunks=lines[i].split(/(<[^>]+>|\{\\[^}]+\})/g);
    for (let j=0;j<chunks.length;j+=2) {
      if (!chunks[j].trim()) continue;
      fragments.push({i,chunks,j});
      parts.push(chunks[j]);
    }
  }
  const translated=await translateParts(parts,translate);
  fragments.forEach(({i,chunks,j},k)=>{
    chunks[j]=translated[k].replace(/[\r\n]+/g,' ');
    lines[i]=chunks.join('');
  });
  return lines.join('');
}

export async function translateWord(data,translate) {
  if (typeof data==='string') throw Error('Choose a DOCX file');
  const reader=new ZipReader(new Uint8ArrayReader(data),{useWebWorkers:false});
  const writer=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
  try {
    const entries=await reader.getEntries();
    if (!entries.some(e=>e.filename==='word/document.xml') || entries.length>2000) throw Error('Expected a Word DOCX file');
    let total=0;
    const seen=new Set(),files=[],nodes=[];
    for (const entry of entries) {
      if (entry.directory) continue;
      const name=entry.filename;
      if (seen.has(name) || name.startsWith('/') || /[\\:\0]/.test(name) || name.split('/').includes('..') ||
          entry.encrypted || /vbaProject\.bin$/i.test(name)) throw Error('Unsupported Word archive');
      seen.add(name);
      total+=entry.uncompressedSize;
      if (!Number.isSafeInteger(total) || total>64*1024*1024) throw Error('Unpacked document exceeds 64 MiB');
      const bytes=new Uint8Array(entry.uncompressedSize);
      let offset=0;
      await entry.getData(new WritableStream({write(chunk){bytes.set(chunk,offset);offset+=chunk.length;}}),{checkSignature:true});
      if (offset!==bytes.length) throw Error('Incomplete document');
      const file={name,bytes};
      if (/^word\/(document|header\d+|footer\d+|footnotes|endnotes)\.xml$/.test(name)) {
        const xml=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
        if (/<!DOCTYPE/i.test(xml)) throw Error('Unsupported document XML');
        file.dom=new DOMParser({onError(){throw Error('Invalid document XML');}}).parseFromString(xml,'application/xml');
        for (const node of file.dom.getElementsByTagNameNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main','t'))
          if (node.textContent.trim()) nodes.push(node);
      }
      files.push(file);
    }
    const translated=await translateParts(nodes.map(node=>node.textContent),translate);
    nodes.forEach((node,i)=>{node.textContent=translated[i];});
    for (const {name,bytes,dom} of files) {
      const output=dom?new TextEncoder().encode(new XMLSerializer().serializeToString(dom)):bytes;
      await writer.add(name,new Uint8ArrayReader(output));
    }
    return await writer.close();
  } finally { await reader.close(); }
}

export function languageWorkflows(components) {
  const find=(category,name)=>components.find(t=>t.category===category && t.name===name);
  const translate=find('text','translate'), transcribe=find('audio','transcribe'), burn=find('video','subtitles');
  const workflows=[];
  if (transcribe && burn) {
    workflows.push(tool('video/auto-subtitles','Transcribe speech locally and burn timed captions into video',
      async (source,p)=>{
        const transcript=await transcribe.run(source,{format:'srt',...(p.language?{language:p.language}:{})});
        return burn.run(source,{...p,srt:transcript.data});
      },[...transcribe.params.filter(field=>field.name==='language'),...burn.params.filter(field=>field.name!=='srt')],'video','video'));
  }
  if (translate) {
    const batch=p=>async strings=>{
      const result=await translate.run({type:'text',data:JSON.stringify(strings)},{...p,batch:'yes'});
      return JSON.parse(result.data);
    };
    workflows.push(tool('text/translate-subtitles','Translate SRT or WebVTT and keep timings and line breaks',
      async ({data},p)=>({type:'text',data:await translateCues(data,batch(p))}),translate.params,['text','binary'],'text'));
    workflows.push(tool('docs/translate-docx','Translate Word text runs while keeping formatting, tables and pictures',
      async ({data},p)=>({type:'binary',mimeType:docx,extension:'docx',data:await translateWord(data,batch(p))}),
      translate.params,'binary','binary'));
  }
  return workflows;
}
