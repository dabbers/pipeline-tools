const {open,copyFile,constants}=require('node:fs/promises');
const {join}=require('node:path');

const limit=500*1024*1024;
const formats=new Map([
  ['video/mp4','mp4'],['video/webm','webm'],['video/quicktime','mov'],
  ['video/x-matroska','mkv'],['video/x-msvideo','avi'],['video/mpeg','mpeg'],
  ['video/x-m4v','m4v'],['video/mp2t','ts'],['video/ogg','ogv'],['video/3gpp','3gp']
]);

// An isolated Electron session and a disposable directory per download.
// Never use remote filenames and only publish a fully received video.
module.exports=async function directVideo(session,url,directory,choose) {
  if (url.protocol!=='https:' || url.username || url.password) throw Error('Use a direct HTTPS video link.');
  session.webRequest.onBeforeRequest(({url},callback)=>callback({cancel:!url.startsWith('https:')}));
  const request=new AbortController();
  const timer=setTimeout(()=>request.abort(),300000);
  try {
    const response=await session.fetch(url.href,{credentials:'omit',signal:request.signal});
    const mime=response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    const ext=formats.get(mime);
    if (!response.ok || !response.body || response.status===206 || !ext)
      throw Error('Use a direct HTTPS video link or install yt-dlp for supported sites.');
    if (Number(response.headers.get('content-length'))>limit) throw Error('Video exceeds 500 MiB.');
    const destination=await choose('video.'+ext);
    if (!destination) return;
    const temp=join(directory,'download');
    const file=await open(temp,'wx',0o600);
    let size=0;
    try {
      for await (const chunk of response.body) {
        size+=chunk.length;
        if (size>limit) throw Error('Video exceeds 500 MiB.');
        await file.writeFile(chunk);
      }
    } finally {await file.close();}
    if (!size) throw Error('Video download was empty.');
    await copyFile(temp,destination,constants.COPYFILE_EXCL);
  } finally {
    clearTimeout(timer);
    request.abort();
  }
};
