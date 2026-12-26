import { open, realpath, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import mime from 'mime-types';
import { z } from 'zod';
import { executePipeline, getAllTools } from '../server/pipeline.js';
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

async function read(root, name) {
  if (path.isAbsolute(name) || name.includes(':')) throw Error('Use a relative path');
  const target = await realpath(path.resolve(root, name));
  const relative = path.relative(root, target);
  if (!relative || relative.split(path.sep)[0] === '..' || path.isAbsolute(relative)) throw Error('Outside workspace');
  const handle = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!(await handle.stat()).isFile()) throw Error('Expected a regular file');
    return { buffer: await handle.readFile(), originalname: path.basename(name), mimetype: mime.lookup(name) || 'application/octet-stream' };
  } finally {
    await handle.close();
  }
}

export async function run(request, directory) {
  const { steps, text, files, output, batch } = schema.parse(request);
  if (batch && (!output || !files)) throw Error('Batch needs input files and a new ZIP output filename');
  if (text !== undefined && files) throw Error('Choose text or files');
  if (output && (!/^[\w -][\w .-]*$/.test(output) || /[ .]$/.test(output) ||
    /^(con|prn|aux|nul|com\d|lpt\d) *(\.|$)/i.test(output))) throw Error('Invalid output filename');
  const root = await realpath(directory);
  const inputs = {};
  for (const name of files ?? []) inputs['file' + Object.keys(inputs).length] = await read(root, name);
  const pipeline = { batch, steps: steps.map(({ tool, params }, i) => {
    const spec = tools.find(t => t.id === tool);
    if (!spec) throw Error('Unknown local tool: ' + tool);
    if (Object.keys(params ?? {}).some(key => !spec.params.some(p => p.name === key))) throw Error('Unknown parameter for ' + tool);
    if (spec.multiInput && (i || !files)) throw Error('Start with files for multi-input tools');
    if (!batch && !i && !spec.multiInput && files?.length > 1) throw Error('Expected a single input');
    const type = i ? 'previous' : spec.multiInput ? 'multi-upload' : files ? 'upload' : 'text';
    return { tool, params: parameters(spec, params), id: 'step' + i, input: { type } };
  }) };
  const { result } = await executePipeline(pipeline, { file: inputs.file0, text }, inputs);
  const { type, mimeType, data } = result;
  if (!output) {
    if (type !== 'text') throw Error('Supply output for binary results');
    return { type, data };
  }
  await writeFile(path.join(root, output), data, { flag: 'wx', mode: 0o600 });
  return { type, mimeType, output, bytes: Buffer.byteLength(data) };
}
