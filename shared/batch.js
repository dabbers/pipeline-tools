import JSZip from 'jszip';

const extensions = {
  'image/jpeg':'jpg','audio/mpeg':'mp3','audio/mp4':'m4a','video/quicktime':'mov','video/x-matroska':'mkv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx'
};
function suffix(result) {
  if(result.type==='text') return 'txt';
  const ext=result.extension || extensions[result.mimeType] || result.mimeType?.split('/')[1];
  return /^[a-z0-9]{1,8}$/i.test(ext||'') ? ext : 'bin';
}

export async function executeBatch(pipeline, files, execute) {
  if(!Object.keys(files).length || pipeline.steps[0].input.type!=='upload' ||
    pipeline.steps.slice(1).some(s=>s.input.type!=='previous')) throw Error('Batch mode requires file input and a linear pipeline');
  const zip = new JSZip();
  const timings = Object.create(null);
  let i=0;
  for(const file of Object.values(files)) {
    const steps = pipeline.steps.map((step,index)=>index?step:{...step,input:{type:'upload'}});
    const run = await execute({steps},{file},{});
    const stem = (file.originalname || 'output').replace(/\.[^.]*$/,'').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80);
    zip.file(++i+'-'+stem+'.'+suffix(run.result),run.result.data);
    for(const [id,ms] of Object.entries(run.timings)) timings[id]=(timings[id]||0)+ms;
  }
  const data=await zip.generateAsync({type:'uint8array'});
  return {result:{type:'binary',mimeType:'application/zip',data},timings,intermediates:{}};
}
