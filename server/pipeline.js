// Pipeline execution engine
import { textTools } from './tools/text-tools.js';
import { imageTools } from './tools/image-tools.js';
import { videoTools, hevc } from './tools/video-tools.js';
import { pdfTools } from './tools/pdf-tools.js';
import { jsonTools, setExecutePipeline } from '../shared/json-tools.js';
import { TOOL_REGISTRY } from '../shared/catalog.js';
import { createEngine } from '../shared/engine.js';
import { extensions } from './tools/extensions.js';
import { installed } from './tools/media.js';

const toolExecutors = {
  text: textTools,
  image: imageTools,
  video: videoTools,
  pdf: pdfTools,
  json: jsonTools
};


const catalog = structuredClone(TOOL_REGISTRY);
if (hevc) catalog.video.find(t=>t.name==='compress').params.push({
  name:'codec',type:'select',options:['h264','hevc'],default:'h264',description:'Output codec'
});
catalog.video = catalog.video.filter(t =>
  (!['get-length','get-resolution','truncate-end'].includes(t.name) || installed('ffprobe')) &&
  (['get-length','get-resolution'].includes(t.name) || installed('ffmpeg')));
export const { executePipeline, validatePipeline, getToolDefinition, getAllTools } =
  createEngine(catalog, toolExecutors, extensions, { allowUrl: !process.versions.electron });
setExecutePipeline(executePipeline);
