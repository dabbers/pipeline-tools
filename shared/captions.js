// Parse text here so the subtitle filter only ever opens an app-written SRT.
function timestamp(value) {
  const match = /^(?:(\d{1,2}):)?([0-5]\d):([0-5]\d)[.,](\d{3})$/.exec(value);
  if (!match) throw Error('Expected an SRT or WebVTT timestamp');
  const [,h='0',m,s,ms] = match;
  return ((Number(h)*60+Number(m))*60+Number(s))*1000+Number(ms);
}

function format(ms) {
  const pad = n => String(Math.floor(n)).padStart(2,'0');
  return [pad(ms/3600000),pad(ms/60000%60),pad(ms/1000%60)].join(':')+','+String(ms%1000).padStart(3,'0');
}

export function captions(data, offset) {
  if (!data || data.length > 4*1024*1024) throw Error('Choose a nonempty caption file up to 4 MiB');
  const text = typeof data === 'string' ? data : new TextDecoder('utf-8',{fatal:true}).decode(data);
  const blocks = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim().split(/\n(?:[ \t]*\n)+/);
  const vtt = /^WEBVTT(?:\s|$)/.test(blocks[0]);
  const delay = Math.round(offset*1000);
  const cues = [];
  for (const block of blocks) {
    if (vtt && /^(WEBVTT|STYLE|REGION|NOTE)(?:\s|$)/.test(block)) continue;
    const lines = block.split('\n');
    if (!lines[0].includes('-->')) lines.shift();
    const range = /^\s*(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines.shift() || '');
    if (!range || !lines.length) throw Error('Expected SRT or WebVTT cues with timestamps and text');
    const start = timestamp(range[1])+delay, end = timestamp(range[2])+delay;
    if (end<=start) throw Error('Caption end must follow its start');
    if (end<=0) continue;
    cues.push([cues.length+1,format(Math.max(0,start))+' --> '+format(end),...lines].join('\n'));
  }
  if (!cues.length) throw Error('No captions at or after the start of the video');
  return cues.join('\n\n')+'\n';
}
