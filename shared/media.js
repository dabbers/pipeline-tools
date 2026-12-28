import { captions } from './captions.js';
import JSZip from 'jszip';
import { tool, number, choice, string } from './components.js';

const types = { m4a:'audio/mp4', aiff:'audio/aiff', m4v:'video/x-m4v', mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', flac:'audio/flac', mp4:'video/mp4',
  mov:'video/quicktime', webm:'video/webm', mkv:'video/x-matroska', gif:'image/gif' };

// Restrict demuxers to self-contained media. Never accept playlists or command fragments.
export const inputFlags = ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mp3,wav,aac,aiff,flac,ogg,mpeg,mpegts,gif,png_pipe,jpeg_pipe,webp_pipe'];

export function mediaComponents({ processFiles, readdir, join, readFile, writeFile, mobile=false }) {
  async function archive(dir, prefix) {
    const zip = new JSZip();
    const names = (await readdir(dir)).filter(name => name.startsWith(prefix));
    if (!names.length) throw Error('No pages or frames produced');
    if (names.length > 5000) throw Error('More than 5,000 frames. Shorten the range or lower the frame rate.');
    let total = 0;
    for (const name of names.sort()) {
      const data = await readFile(join(dir, name));
      total += data.length;
      if (total > 256*1024*1024) throw Error('Frames exceed 256 MiB. Shorten the range or lower the frame rate.');
      zip.file(name, data);
    }
    return { type: 'binary', mimeType: 'application/zip', data: await zip.generateAsync({ type: 'uint8array' }) };
  }

  const media = (id, description, args, params = [], extension, multi = false) => {
    const category = id.split('/')[0];
    const ext = extension ?? (category === 'audio' ? 'mp3' : 'mp4');
    const type = ext === 'mp3' ? 'audio' : ext === 'gif' ? 'image' : ext === 'zip' ? 'binary' : category;
    return tool(id, description, (input, p) => processFiles(input, async (dir, files, command) => {
      const format = p.format ?? ext;
      const out = format === 'zip' ? 'frame-%06d.' + p.image : 'output.' + format;
      // Stream copy needs the preceding keyframe. Output seeking discards
      // packets until the next keyframe and can leave a short clip empty.
      const seek = p.mode==='keyframe copy' ? ['-ss', String(p.start)] : [];
      await command('ffmpeg', ['-nostdin', '-v', 'error', ...files.flatMap(f => [...inputFlags, ...seek, '-i', f]),
        ...await args(p, files, command), out]);
      if (format === 'zip') return archive(dir, 'frame-');
      return { type, data: await readFile(join(dir, out)), mimeType: types[format] };
    }), params, category, type, multi);
  };
  function subtitleTool(file) {
    const component = tool(file ? 'video/subtitle-file' : 'video/subtitles',
      file ? 'Burn captions from a video followed by an SRT or WebVTT file' : 'Burn pasted SRT or WebVTT captions into video',
      (input,p) => {
        if (file && (input.files?.length!==2 || input.files[0].type!=='video')) throw Error('Select video then captions');
        const srt = captions(file ? input.files[1].data : p.srt, p.offset);
        return processFiles(file ? input.files[0] : input, async (dir,files,command) => {
          await writeFile(join(dir,'captions.srt'),srt);
          // libass force_style follows legacy SSA alignment numbering.
          const align = {bottom:2,center:10,top:6}[p.position];
          const style = 'FontSize='+p.size+',Alignment='+align+',Outline=1';
          await command('ffmpeg',['-nostdin','-v','error',...inputFlags,'-i',files[0],
            '-vf', "subtitles=captions.srt:force_style='"+style+"'",'-c:a','aac','out.mp4']);
          return { type:'video',mimeType:'video/mp4',data:await readFile(join(dir,'out.mp4')) };
        });
      },[...(file ? [] : [{...string('srt'),multiline:true}]),
        {...number('offset',0,-86400,86400),description:'Shift captions in seconds. Positive values delay them.'},
        number('size',18,6,96),choice('position','bottom','center','top')],
      file ? ['video','text','binary'] : 'video','video',file);
    if (file) component.orderedInputs=[['video'],['text','binary']];
    return component;
  }
  const trim = [number('start', 0, 0), number('duration', 10, 0.001)];
  const speed = [number('factor', 1.5, .5, 2)];
  return [
    ...(mobile ? [
      media('video/compress','Compress video to MP4', p=>['-c:v','libx264','-crf',String(p.crf),'-preset','ultrafast','-c:a','aac'],[number('crf',28,1,50)]),
      media('video/resize','Resize proportionally by width', p=>['-vf',p.preset?'scale=-2:'+parseInt(p.preset):'scale='+p.width+':-2'],[number('width',640,2,4096),{...choice('preset','480p','720p','1080p'),default:undefined}]),
      media('video/extract-audio','Extract audio as MP3',()=>['-vn'],[],'mp3'),
      media('video/extract-video','Mute video',()=>['-an']),
      tool('video/info','Inspect media streams',input=>processFiles(input,async (_,files,command)=>({
        type:'text',data:(await command('ffprobe',['-v','error',...inputFlags,'-show_streams','-of','json',files[0]])).stdout
      })),[],['video','audio'],'text')
    ] : []),
    ...['audio','video'].flatMap(category => [
      media(category + '/trim', 'Keep a segment in seconds', p =>
        p.mode==='keyframe copy' ? ['-t',String(p.duration),'-c','copy'] : ['-ss',String(p.start),'-t',String(p.duration)],
        category==='video' ? [...trim,{...choice('mode','precise','keyframe copy'),description:'Keyframe copy can retain hidden frames before the cut. Use precise to remove them.'}] : trim),
      media(category + '/speed', 'Change playback speed', p => [
        ...(category === 'video' ? ['-vf', 'setpts=PTS/' + p.factor] : []), '-af', 'atempo=' + p.factor], speed),
      media(category + '/reverse', 'Reverse playback', () => [
        ...(category === 'video' ? ['-vf', 'reverse'] : []), '-af', 'areverse']),
      media(category + '/merge', category === 'video' ? 'Join clips with audio, padding silent tracks as needed' : 'Join audio tracks',
        async (_, files, command) => {
          if (category === 'audio') {
            const inputs = files.map((_,i) => '['+i+':a:0]').join('');
            return ['-filter_complex', inputs + 'concat=n=' + files.length + ':v=0:a=1'];
          }
          const probes = [];
          for (const file of files) {
            const { stdout } = await command('ffprobe',['-v','error',...inputFlags,'-show_streams','-show_format','-of','json',file]);
            const probe = JSON.parse(stdout);
            if (!Number.isFinite(Number(probe.format.duration))) {
              const { stdout: count } = await command('ffprobe',['-v','error',...inputFlags,
                '-select_streams','v:0','-count_packets','-show_entries','stream=nb_read_packets','-of','csv=p=0',file]);
              const [num,den] = probe.streams.find(t => t.codec_type === 'video').avg_frame_rate.split('/').map(Number);
              probe.format.duration = Number(count)*den/num;
            }
            probes.push(probe);
          }
          const first = probes[0].streams.find(s => s.codec_type === 'video');
          if (!first) throw Error('No video stream');
          const w = first.width + first.width%2, h = first.height + first.height%2;
          const filters = [];
          let streams = '';
          probes.forEach(({ streams: tracks, format },i) => {
            const duration = Number(format.duration);
            if (!Number.isFinite(duration) || duration<=0) throw Error('Cannot determine clip length');
            filters.push('['+i+':v]scale='+w+':'+h+':force_original_aspect_ratio=decrease,pad='+w+':'+h+
              ':(ow-iw)/2:(oh-ih)/2,setsar=1,setpts=PTS-STARTPTS[v'+i+']');
            const audio = tracks.some(t => t.codec_type==='audio') ?
              '['+i+':a:0]aresample=48000,aformat=channel_layouts=stereo,apad' : 'anullsrc=r=48000:cl=stereo';
            filters.push(audio+',atrim=duration='+duration+',asetpts=PTS-STARTPTS[a'+i+']');
            streams += '[v'+i+'][a'+i+']';
          });
          return ['-filter_complex',filters.join(';')+';'+streams+'concat=n='+files.length+':v=1:a=1','-pix_fmt','yuv420p'];
        }, [], undefined, true)
    ]),
    {...tool('video/replace-audio','Choose a video followed by its replacement audio file',
      (input,p) => processFiles(input, async (dir,files,command) => {
        if (files.length!==2 || input.files[0].type!=='video' || input.files[1].type!=='audio') throw Error('Select video then audio');
        await command('ffmpeg',['-nostdin','-v','error',...files.flatMap(f=>[...inputFlags,'-i',f]),
          '-map','0:v:0',...(p.mode==='mix' ? ['-filter_complex','[0:a:0][1:a:0]amix=inputs=2:duration=longest,apad[mixed]','-map','[mixed]'] :
            ['-map','1:a:0','-af','apad']),'-shortest','out.mp4']);
        return { type:'video',mimeType:'video/mp4',data:await readFile(join(dir,'out.mp4')) };
      }),[choice('mode','replace','mix')],['video','audio'],'video',true),orderedInputs:[['video'],['audio']]},
    subtitleTool(false), subtitleTool(true),
    ...(!mobile ? [tool('text/speech','Synthesize spoken English as WAV with the FFmpeg Flite filter',
      (input,p) => processFiles(input,async (dir,_,command) => {
        await command('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','flite=textfile=source0:voice='+p.voice,'speech.wav']);
        return {type:'audio',mimeType:'audio/wav',data:await readFile(join(dir,'speech.wav'))};
      }),[choice('voice','slt','kal','rms','awb')],'text','audio')] : []),
    media('video/cleanup','Reduce background noise on a video soundtrack',()=>['-af','afftdn']),
    media('video/flip','Mirror video',p=>['-vf',p.direction],[choice('direction','hflip','vflip')]),
    media('audio/convert', 'Convert audio format', () => ['-vn'], [choice('format','mp3','flac','wav','ogg','m4a','aiff')]),
    media('audio/normalize', 'Normalize loudness to -16 LUFS', () => ['-af','loudnorm=I=-16:TP=-1.5:LRA=11']),
    media('audio/cleanup', 'Reduce steady background noise', () => ['-af','afftdn']),
    media('audio/volume', 'Adjust volume in decibels', p => ['-af','volume=' + p.db + 'dB'], [number('db', 3, -60, 30)]),
    media('video/convert', 'Convert video format', () => [], [choice('format','mp4','webm','mkv','mov','m4v')]),
    media('video/rotate', 'Rotate clockwise', p => ['-vf', {90:'transpose=1',180:'hflip,vflip',270:'transpose=2'}[p.degrees]],
      [choice('degrees','90','180','270')]),
    media('video/crop', 'Crop a video in pixels', p => ['-vf', 'crop=' + [p.width,p.height,p.left,p.top].join(':')],
      [number('width',640,2), number('height',360,2), number('left',0,0), number('top',0,0)]),
    media('video/gif', 'Create an animated GIF', p => ['-vf','fps=' + p.fps + ',scale=480:-1','-an'], [number('fps',10,1,30)], 'gif'),
    media('video/frames', 'Export a time range as a ZIP of up to 5,000 frames (256 MiB)', p => {
      if (p.end && p.end<=p.start) throw Error('Frame range must end after it starts');
      const trim = 'trim=start='+p.start+(p.end ? ':end='+p.end : '');
      return ['-vf',trim+',setpts=PTS-STARTPTS,fps='+p.fps+':round=up',
        '-frames:v','5001',...(p.image==='jpg'?['-q:v',String(Math.round(31-p.quality*0.29))]:[])];
    }, [number('fps',1,.01,60),choice('image','jpg','png'),number('start',0,0),
      {...number('end',0,0),description:'End in seconds, 0 for the entire clip'},
      {...number('quality',90,1,100),description:'JPEG quality'}], 'zip'),
    media('image/gif', 'Animate matching-size images in selection order', (p, files) => [
      '-filter_complex', files.map((_, i) => '[' + i + ':v]loop=loop=' + (p.frames-1) +
        ':size=1,setpts=N/25/TB[v' + i + '];').join('') + files.map((_,i) => '[v' + i + ']').join('') +
        'concat=n=' + files.length + ':v=1:a=0'], [number('frames', 12, 1, 250)], 'gif', true)
  ];

}
