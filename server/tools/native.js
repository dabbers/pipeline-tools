import { visionTools } from '../../shared/vision.js';
import { execFileSync } from 'node:child_process';
import { join, isAbsolute } from 'node:path';
import { readFile, writeFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { installed, processFiles, inputFlags } from './media.js';
import { raster, png, extract } from '../../shared/documents.js';
import { tool, choice, string } from '../../shared/components.js';

export const nativeTools = [];
if (process.platform === 'darwin') {
  nativeTools.push(tool('text/speech','Export WAV using the macOS system voice',
    input => processFiles(input,async (dir,_,command)=>{
      await command('/usr/bin/say',['-f','source0','-o','speech.wav','--data-format=LEI16@22050']);
      return {type:'audio',mimeType:'audio/wav',data:await readFile(join(dir,'speech.wav'))};
    }),[],'text','audio'));
}
if (installed('tesseract')) {
  nativeTools.push(tool('pdf/searchable','OCR scanned pages with Tesseract and create a searchable PDF',
    input => processFiles(input,async (dir,_,command) => {
      const out = await PDFDocument.create();
      await raster(input.data,2,async image=>{
        await writeFile(join(dir,'scan.png'),png(image));
        await command('tesseract',['scan.png','page','--dpi','144','pdf']);
        const source = await PDFDocument.load(await readFile(join(dir,'page.pdf')));
        out.addPage((await out.copyPages(source,[0]))[0]);
      });
      return {type:'pdf',mimeType:'application/pdf',data:await out.save()};
    }),[],'pdf'));
}

// Trusted local documents only. Enable explicitly on machines with LibreOffice.
if (process.env.PIPELINE_OFFICE === '1' && installed('soffice')) {
  const formats = {
    docx:['pdf','odt','txt'], pptx:['pdf','odp'], xlsx:['pdf','ods','csv'],
    odt:['pdf','docx'], ods:['pdf','xlsx'], odp:['pdf','pptx'], rtf:['pdf','docx']
  };
  for (const [ext,targets] of Object.entries(formats)) {
    const outputByFormat=Object.fromEntries(targets.map(format=>[format,
      format==='pdf'?'pdf':['txt','csv'].includes(format)?'text':'binary']));
    nativeTools.push({...tool('docs/'+ext,'Convert '+ext.toUpperCase()+' with LibreOffice',
      (input,p)=>processFiles(input,async (dir,_,command)=>{
        const source='source.'+ext;
        await rename(join(dir,'source0'),join(dir,source));
        await command('soffice',['-env:UserInstallation='+pathToFileURL(join(dir,'profile')).href,
          '--headless','--norestore','--convert-to',p.format,'--outdir',dir,source]);
        const data=await readFile(join(dir,'source.'+p.format));
        const type=outputByFormat[p.format];
        if (type==='pdf') return {type,mimeType:'application/pdf',data};
        if (type==='text') return {type,mimeType:p.format==='txt'?'text/plain':'text/csv',
          extension:p.format,data:new TextDecoder().decode(data)};
        return {type,mimeType:'application/octet-stream',extension:p.format,data};
      }),[choice('format',...targets)],'binary','pdf'),outputByFormat});
  }
}

// Models are installed and configured locally by the operator. The worker
// accepts fixed tasks, never a shell command, model URL or user-supplied path.
const python = process.env.PIPELINE_PYTHON;
if (python && isAbsolute(python) && existsSync(python)) {
  const available = new Set();
  const requested = process.env.PIPELINE_MODELS?.split(',') ?? [];
  try {
    const modules = {faces:'cv2',background:'cv2,onnxruntime',translation:'argostranslate',
      transcription:'faster_whisper',language:'llama_cpp'};
    const probe = 'import importlib.util,json,sys; print(json.dumps([key for key,names in json.loads(sys.argv[1]).items() if all(importlib.util.find_spec(n) for n in names.split(","))]))';
    for (const key of JSON.parse(execFileSync(python,['-I','-c',probe,JSON.stringify(modules)],{timeout:5000}))) {
      if (requested.includes(key)) available.add(key);
    }
  } catch { console.error('Cannot discover optional local models'); }
  for (const [name,env] of Object.entries({language:'PIPELINE_GGUF',background:'PIPELINE_U2NET',transcription:'PIPELINE_WHISPER'})) {
    if (!isAbsolute(process.env[env] || '') || !existsSync(process.env[env])) available.delete(name);
  }
  const script = fileURLToPath(new URL('./models.py',import.meta.url));
  for (const [id,feature,label,input,output,params] of [
    ['text/answer','language','Answer a question with a local GGUF model',['text','pdf'],'text',[string('question')]],
    ['text/abstract','language','Summarize with a local GGUF model',['text','pdf'],'text',[]],
    ['image/blur-faces','faces','Detect and blur faces with OpenCV','image','image',[]],
    ['image/remove-background','background','Cut out the subject using a local ONNX model','image','image',[]],
    ['text/translate','translation','Translate using installed Argos language packs','text','text',[string('from'),string('to')]],
    ['audio/transcribe','transcription','Transcribe audio or video using local Whisper weights',['audio','video'],'text',[choice('format','text','srt')]]
  ]) {
    if (!available.has(feature)) continue;
    nativeTools.push(tool(id,label,(source,options)=>processFiles(source,async (dir,_,command)=>{
      if (source.type==='pdf') await writeFile(join(dir,'source0'),await extract(source.data,true));
      await writeFile(join(dir,'params.json'),JSON.stringify(options));
      await command(python,['-I',script,feature]);
      const data = await readFile(join(dir,'result'));
      return output==='image' ? {type:'image',mimeType:'image/png',data} : {type:'text',data:data.toString('utf8')};
    }),params,input,output));
  }
}

const vision = fileURLToPath(new URL('../../apps/bin/pipeline-vision',import.meta.url));
if (process.platform==='darwin' && existsSync(vision)) {
  const components = visionTools((action,data)=>processFiles({data},async (dir,_,command)=>{
    await command(vision,[action]);
    return readFile(join(dir,'result'));
  }));
  let features = [];
  try {
    features=execFileSync(vision,['capabilities'],{encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']}).trim().split(',');
  } catch { /* Vision-only helpers predate capability discovery. */ }
  for (const [feature,id,label,types,fields] of [
    ['translation','text/translate','Translate using installed Apple languages',['text'],[string('from'),string('to')]],
    ['language','text/answer','Answer a question about text or a PDF with Apple Intelligence',['text','pdf'],[string('question')]],
    ['language','text/abstract','Summarize text or a PDF with Apple Intelligence',['text','pdf'],
      [choice('length','short','one-line','detailed'),choice('style','paragraph','bullets')]],
    ['speech','audio/transcribe','Transcribe with installed Apple Speech models',['audio','video'],
      [{...string('language'),default:'en-US'},choice('format','text','timestamps','srt')]]
  ]) {
    if (!features.includes(feature) || (feature==='speech' && !installed('ffmpeg'))) continue;
    components.push(tool(id,label,(source,options)=>processFiles(source,async (dir,_,command)=>{
      if (source.type==='pdf') await writeFile(join(dir,'source0'),await extract(source.data,true));
      if (feature==='speech') await command('ffmpeg',['-nostdin','-v','error',...inputFlags,'-i','source0',
        '-vn','-ac','1','-ar','16000','-c:a','pcm_s16le','audio.wav']);
      await writeFile(join(dir,'params.json'),JSON.stringify(options));
      await command(vision,[id.split('/')[1]]);
      return {type:'text',data:await readFile(join(dir,'result'),'utf8')};
    }),fields,types,'text'));
  }
  nativeTools.push(...components.filter(t=>!nativeTools.some(other=>other.category===t.category && other.name===t.name)));
}
