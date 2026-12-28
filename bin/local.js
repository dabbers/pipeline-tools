import { readdir, lstat, open, realpath, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import mime from 'mime-types';
import { z } from 'zod';
import { executePipeline, getAllTools } from '../server/pipeline.js';
import { detectType } from '../shared/engine.js';
import { scanStorage } from '../server/storage.js';
import { inspectBytes, checksum } from './inspect.js';
import { parameters } from '../shared/components.js';

export const schema = z.strictObject({
  steps: z.array(z.strictObject({
    tool: z.string().describe('category/name from list_tools'),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional()
  })).min(1).max(64),
  batch: z.boolean().optional().describe('Apply a linear pipeline to each input separately, returning a ZIP. Supply output.'),
  text: z.string().optional(),
  files: z.array(z.string()).min(1).max(100).optional().describe('Relative input paths in the configured workspace'),
  output: z.string().optional().describe('New filename at workspace root. Required for binary results.')
});

export const tools = Object.values(getAllTools()).flat()
  .filter(t => !t.name.startsWith('json-pipeline'))
  .map(t => ({ id: t.category + '/' + t.name, ...t }));

async function resolvePath(root, name) {
  if (path.isAbsolute(name) || name.includes(':')) throw Error('Use a relative path');
  const target = await realpath(path.resolve(root, name));
  const relative = path.relative(root, target);
  if (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative)) throw Error('Outside workspace');
  return target;
}

export async function listFiles(directory, {folder, offset=0, limit=50}) {
  const root = await realpath(directory);
  const dir = folder && folder!=='.' ? await resolvePath(root,folder) : root;
  const entries = (await readdir(dir,{withFileTypes:true}))
    .filter(e=>!e.name.startsWith('.') && (e.isFile() || e.isDirectory()))
    .sort((a,b)=>a.name.localeCompare(b.name));
  const files = await Promise.all(entries.slice(offset,offset+limit).map(async entry=>{
    const file = path.join(dir,entry.name);
    const name = path.relative(root,file);
    if (entry.isDirectory()) return {name,type:'directory'};
    return {name,type:detectType(mime.lookup(name)||''),bytes:(await lstat(file)).size};
  }));
  return {files,next:offset+limit<entries.length ? offset+limit : null};
}

export const storageSchema=z.strictObject({
  folder:z.string().optional().describe('Relative folder, defaults to workspace root'),
  limit:z.number().int().min(1).max(50).optional().describe('Maximum results per list, default 20'),
  duplicates:z.boolean().optional().describe('Read and compare the contents of nonempty files sharing a size')
});

export async function storage(request,directory) {
  const {folder,...options}=storageSchema.parse(request);
  const root=await realpath(directory);
  return scanStorage(folder && folder!=='.'?await resolvePath(root,folder):root,options);
}

export const inspectSchema = z.strictObject({
  file:z.string().min(1).describe('Relative workspace file path'),
  preview:z.boolean().optional().describe('Include a JPEG thumbnail, visible to the client. Default false.'),
  page:z.number().int().positive().optional().describe('PDF page number, starting at 1'),
  seconds:z.number().nonnegative().optional().describe('Video preview position in seconds')
});

export async function inspect(request,directory) {
  const options=inspectSchema.parse(request);
  const file=await read(await realpath(directory),options.file,100*1024*1024);
  return inspectBytes(file,options);
}

async function read(root, name, limit=Infinity) {
  const target = await resolvePath(root,name);
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const stat=await handle.stat();
    if (stat.size>limit) throw Error('Inspection limit is 100 MiB');
    if (!stat.isFile()) throw Error('Expected a regular file');
    return { buffer: await handle.readFile(), originalname: path.basename(name), mimetype: mime.lookup(name) || 'application/octet-stream' };
  } finally {
    await handle.close();
  }
}

async function prepare(request, directory) {
  const { steps, text, files, output, batch } = schema.parse(request);
  if (batch && (!output || !files)) throw Error('Batch needs input files and a new ZIP output filename');
  if (text !== undefined && files) throw Error('Choose text or files');
  if (output && (!/^[\w -][\w .-]*$/.test(output) || /[ .]$/.test(output) ||
    /^(con|prn|aux|nul|com\d|lpt\d) *(\.|$)/i.test(output))) throw Error('Invalid output filename');
  const root = await realpath(directory);
  if (output==='') throw Error('Invalid output filename');
  const pipeline = { batch, steps: steps.map(({ tool, params }, i) => {
    const spec = tools.find(t => t.id === tool);
    if (!spec) throw Error('Unknown local tool: ' + tool);
    if (Object.keys(params ?? {}).some(key => !spec.params.some(p => p.name === key))) throw Error('Unknown parameter for ' + tool);
    if (spec.multiInput && (i || !files || batch)) throw Error('Start with files for multi-input tools');
    if (!batch && !i && !spec.multiInput && files?.length > 1) throw Error('Expected a single input');
    const type = i ? 'previous' : spec.multiInput ? 'multi-upload' : files ? 'upload' : 'text';
    return { tool, params: parameters(spec, params), id: 'step' + i, input: { type } };
  }) };
  return {root,files,output,pipeline,text};
}

export async function validate(request,directory) {
  const {root,files,output,pipeline} = await prepare(request,directory);
  for (const name of files ?? []) {
    if (!(await lstat(await resolvePath(root,name))).isFile()) throw Error('Expected a regular file');
  }
  if (output) {
    try {
      await lstat(path.join(root,output));
      throw Error('Output already exists');
    } catch (err) { if (err.code!=='ENOENT') throw err; }
  }
  let types = files ? files.map(name=>detectType(mime.lookup(name)||'')) : ['text'];
  const steps = pipeline.steps.map(({tool})=>{
    const spec=tools.find(t=>t.id===tool);
    for (const type of types) {
      if (!spec.inputTypes.includes('binary') && !spec.inputTypes.includes(type))
        throw Error(tool+' cannot accept '+type);
    }
    types=[spec.outputType];
    return {tool,outputType:spec.outputType};
  });
  if (!output && types[0]!=='text') throw Error('Supply output for binary results');
  return {steps,outputType:pipeline.batch?'zip':types[0],output};
}

export async function run(request,directory) {
  const {root,files,output,pipeline,text} = await prepare(request,directory);
  const inputs = {};
  for (const name of files ?? []) inputs['file' + Object.keys(inputs).length] = await read(root,name);
  const { result } = await executePipeline(pipeline, { file: inputs.file0, text }, inputs);
  const { type, mimeType, data } = result;
  if (!output) {
    if (type !== 'text') throw Error('Supply output for binary results');
    return { type, data };
  }
  await writeFile(path.join(root, output), data, { flag: 'wx', mode: 0o600 });
  return { type, mimeType, output, bytes: Buffer.byteLength(data), sha256:checksum(data) };
}
