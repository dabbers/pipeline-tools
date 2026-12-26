import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { delimiter } from 'node:path';
import mime from 'mime-types';
import JSZip from 'jszip';
import { tool, number, choice } from '../../shared/components.js';

const exec = promisify(execFile);
export const installed = name => process.env.PATH.split(delimiter).some(dir =>
  existsSync(join(dir, process.platform === 'win32' ? name + '.exe' : name)));

async function processFiles(input, run) {
  const dir = await mkdtemp(join(tmpdir(), 'pipeline-'));
  try {
    const files = input.files ?? [input];
    const names = files.map((_, i) => 'source' + i);
    for (const [i, file] of files.entries()) await writeFile(join(dir, names[i]), file.data);
    const command = async (name, args) => {
      try {
        return await exec(name, args, { cwd: dir, timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
      } catch (err) {
        throw Error(err.stderr?.slice(-800) || err.message);
      }
    };
    return await run(dir, names, command);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function archive(dir, prefix) {
  const zip = new JSZip();
  const names = (await readdir(dir)).filter(name => name.startsWith(prefix));
  if (!names.length) throw Error('No pages or frames produced');
  for (const name of names) zip.file(name, await readFile(join(dir, name)));
  return { type: 'binary', mimeType: 'application/zip', data: await zip.generateAsync({ type: 'nodebuffer' }) };
}

// Restrict demuxers to self-contained media. Never accept playlists or command fragments.
export const inputFlags = ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mp3,wav,aac,flac,ogg,mpeg,mpegts,gif,png_pipe,jpeg_pipe,webp_pipe'];
const media = (id, description, args, params = [], extension, multi = false) => {
  const category = id.split('/')[0];
  const ext = extension ?? (category === 'audio' ? 'mp3' : 'mp4');
  const type = ext === 'gif' ? 'image' : ext === 'zip' ? 'binary' : category;
  return tool(id, description, (input, p) => processFiles(input, async (dir, files, command) => {
    const format = p.format ?? ext;
    const out = format === 'zip' ? 'frame-%06d.jpg' : 'output.' + format;
    await command('ffmpeg', ['-nostdin', '-v', 'error', ...files.flatMap(f => [...inputFlags, '-i', f]),
      ...args(p, files), out]);
    if (format === 'zip') return archive(dir, 'frame-');
    return { type, data: await readFile(join(dir, out)), mimeType: mime.lookup(out) };
  }), params, category, type, multi);
};
const trim = [number('start', 0, 0), number('duration', 10, 0.001)];
const speed = [number('factor', 1.5, .5, 2)];
export const mediaTools = [
  ...['audio','video'].flatMap(category => [
    media(category + '/trim', 'Keep a segment in seconds', p => ['-ss', String(p.start), '-t', String(p.duration)], trim),
    media(category + '/speed', 'Change playback speed', p => [
      ...(category === 'video' ? ['-vf', 'setpts=PTS/' + p.factor] : []), '-af', 'atempo=' + p.factor], speed),
    media(category + '/reverse', 'Reverse playback', () => [
      ...(category === 'video' ? ['-vf', 'reverse'] : []), '-af', 'areverse']),
    media(category + '/merge', category === 'video' ? 'Join matching video dimensions, silent output' : 'Join audio tracks',
      (_, files) => {
        const video = category === 'video';
        const streams = files.map((_, i) => '[' + i + (video ? ':v:0]' : ':a:0]')).join('');
        return ['-filter_complex', streams + 'concat=n=' + files.length + (video ? ':v=1:a=0' : ':v=0:a=1'), ...(video ? ['-an'] : [])];
      }, [], undefined, true)
  ]),
  media('audio/convert', 'Convert audio format', () => ['-vn'], [choice('format','mp3','flac','wav','ogg')]),
  media('audio/normalize', 'Normalize loudness to -16 LUFS', () => ['-af','loudnorm=I=-16:TP=-1.5:LRA=11']),
  media('audio/cleanup', 'Reduce steady background noise', () => ['-af','afftdn']),
  media('audio/volume', 'Adjust volume in decibels', p => ['-af','volume=' + p.db + 'dB'], [number('db', 3, -60, 30)]),
  media('video/convert', 'Convert video format', () => [], [choice('format','mp4','webm','mkv','mov')]),
  media('video/rotate', 'Rotate clockwise', p => ['-vf', {90:'transpose=1',180:'hflip,vflip',270:'transpose=2'}[p.degrees]],
    [choice('degrees','90','180','270')]),
  media('video/crop', 'Crop a video in pixels', p => ['-vf', 'crop=' + [p.width,p.height,p.left,p.top].join(':')],
    [number('width',640,2), number('height',360,2), number('left',0,0), number('top',0,0)]),
  media('video/gif', 'Create an animated GIF', p => ['-vf','fps=' + p.fps + ',scale=480:-1','-an'], [number('fps',10,1,30)], 'gif'),
  media('video/frames', 'Export JPEG frames as a ZIP', p => ['-vf','fps=' + p.fps,'-frames:v','500'], [number('fps',1,.01,30)], 'zip'),
  media('image/gif', 'Animate matching-size images in selection order', (p, files) => [
    '-filter_complex', files.map((_, i) => '[' + i + ':v]loop=loop=' + (p.frames-1) +
      ':size=1,setpts=N/25/TB[v' + i + '];').join('') + files.map((_,i) => '[v' + i + ']').join('') +
      'concat=n=' + files.length + ':v=1:a=0'], [number('frames', 12, 1, 250)], 'gif', true)
];

export const optional = [
  ['pdftotext','pdf/text','Extract embedded text', ['source0','-']],
  ['tesseract','image/ocr','Read text from an image', ['source0','stdout']],
  ['pdftoppm','pdf/images','Render pages as JPEGs in a ZIP', ['-jpeg','source0','page']],
  ['ffprobe','video/info','Inspect codecs and streams', ['-v','error', ...inputFlags,'-show_streams','-of','json','source0']]
].filter(([program]) => installed(program)).map(([program, id, label, args]) =>
  tool(id, label, input => processFiles(input, async (dir, _, command) => {
    const { stdout } = await command(program, args);
    return program === 'pdftoppm' ? archive(dir, 'page') : { type: 'text', data: stdout };
  }), [], id.split('/')[0], program === 'pdftoppm' ? 'binary' : 'text'));
