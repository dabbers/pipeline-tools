import { FFmpeg } from '@ffmpeg/ffmpeg';
import { mediaComponents } from './media.js';



const bytes = data => typeof data==='string' ? new TextEncoder().encode(data) : new Uint8Array(data);

export function wasmMedia(options={}, loadFont) {
  async function processFiles(input, run) {
    const files = input.files ?? [input];
    if (files.reduce((sum,file)=>sum+file.data.length,0)>100*1024*1024) throw Error('WASM media limit is 100 MiB');
    const worker = new FFmpeg();
    const logs = [];
    try {
      await worker.load(options);
      worker.on('log', ({message})=>{logs.push(message);if(logs.length>10) logs.shift();});
      const names = files.map((_,i)=>'source'+i);
      for (const [i,file] of files.entries()) await worker.writeFile(names[i],bytes(file.data));
      const command = async (name,args)=>{
        const captions = args.findIndex(arg=>arg.startsWith('subtitles=captions.srt:'));
        if (captions >= 0) {
          await worker.createDir('/fonts');
          await worker.writeFile('/fonts/DejaVuSans.ttf',bytes(await loadFont()));
          args[captions] = args[captions].replace(":force_style='",":fontsdir=/fonts:force_style='FontName=DejaVu Sans,");
        }
        if (name==='ffprobe') {
          const status = await worker.ffprobe([...args,'-o','probe.txt'],30000);
          if (status) throw Error(logs.join('\n') || 'Cannot inspect the clip');
          return {stdout:await worker.readFile('probe.txt','utf8')};
        }
        if (await worker.exec(args,300000)) throw Error(logs.join('\n') || 'Media operation failed');
      };
      return await run(worker,names,command);
    } finally {worker.terminate();}
  }

  return mediaComponents({
    mobile:true, processFiles,
    join:(worker,name)=>({worker,name}),
    readdir:async worker=>(await worker.listDir('/')).map(entry=>entry.name),
    readFile:({worker,name})=>worker.readFile(name),
    writeFile:({worker,name},data)=>worker.writeFile(name,bytes(data))
  });

}
