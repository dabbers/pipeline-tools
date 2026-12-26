import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { delimiter } from 'node:path';
import { mediaComponents, inputFlags } from '../../shared/media.js';
export { inputFlags };
import { tool } from '../../shared/components.js';

const exec = promisify(execFile);
export const installed = name => (process.env.PATH || "").split(delimiter).some(dir => dir &&
  existsSync(join(dir, process.platform === 'win32' ? name + '.exe' : name)));

export async function processFiles(input, run) {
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

export const mediaTools = mediaComponents({processFiles, readdir, join, readFile, writeFile});

export const optional = [
  ['tesseract','image/ocr','Read text from an image', ['source0','stdout']],
  ['ffprobe','video/info','Inspect video or audio codecs and streams', ['-v','error', ...inputFlags,'-show_streams','-of','json','source0']]
].filter(([program]) => installed(program)).map(([program, id, label, args]) =>
  tool(id, label, input => processFiles(input, async (dir, _, command) => {
    const { stdout } = await command(program, args);
    return { type: 'text', data: stdout };
  }), [], program==='ffprobe'?['video','audio']:'image', 'text'));
