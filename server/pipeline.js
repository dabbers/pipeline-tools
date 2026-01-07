// Pipeline execution engine
import { textTools } from './tools/text-tools.js';
import { imageTools, stackImages } from './tools/image-tools.js';
import { videoTools } from './tools/video-tools.js';
import { pdfTools } from './tools/pdf-tools.js';
import { getToolDefinition } from './tools/registry.js';

const toolExecutors = {
  text: textTools,
  image: imageTools,
  video: videoTools,
  pdf: pdfTools
};

export async function executePipeline(pipeline, inputData, files = {}) {
  const results = {};
  const timings = {};
  let currentInput = null;
  
  // Handle initial input
  if (pipeline.steps.length > 0) {
    const firstStep = pipeline.steps[0];
    currentInput = await resolveInput(firstStep.input, inputData, files, results);
  }
  
  for (const step of pipeline.steps) {
    const startTime = Date.now();
    
    // Get tool definition
    const toolDef = getToolDefinition(step.tool.split('/')[0], step.tool.split('/')[1]);
    if (!toolDef) {
      throw {
        code: 'E2001',
        message: `Unknown tool: ${step.tool}`,
        stepId: step.id,
        recoverable: false
      };
    }
    
    // Resolve input for this step
    if (step.input.type !== 'previous' || step.input.stepIndex !== undefined) {
      currentInput = await resolveInput(step.input, inputData, files, results);
    }
    
    if (!currentInput) {
      throw {
        code: 'E1003',
        message: 'No input available for step',
        stepId: step.id,
        recoverable: true
      };
    }
    
    // Execute tool
    const category = step.tool.split('/')[0];
    const toolName = step.tool.split('/')[1];
    const executor = toolExecutors[category]?.[toolName];
    
    if (!executor) {
      throw {
        code: 'E2001',
        message: `Tool not implemented: ${step.tool}`,
        stepId: step.id,
        recoverable: false
      };
    }
    
    try {
      let result;
      
      // Handle multi-input tools (like stack, pdf/create)
      if (toolDef.multiInput && step.input.type === 'multi-upload') {
        // Collect all files from specified file IDs
        const fileInputs = [];
        for (const fileId of (step.input.fileIds || [])) {
          const file = files[fileId];
          if (file) {
            fileInputs.push({
              type: detectType(file.mimetype),
              data: file.buffer,
              mimeType: file.mimetype
            });
          }
        }
        
        // Create multi-file input based on tool category
        if (category === 'pdf') {
          // PDF tools expect a 'files' array
          currentInput = {
            type: 'multi',
            files: fileInputs,
            data: fileInputs[0]?.data // For fallback compatibility
          };
        } else {
          // Image tools expect an 'images' array (legacy behavior)
          currentInput = {
            type: 'image',
            images: fileInputs,
            data: fileInputs[0]?.data // For fallback compatibility
          };
        }
        
        result = await executor(currentInput, step.params || {});
      } else {
        result = await executor(currentInput, step.params || {});
      }
      
      results[step.id] = result;
      currentInput = result;
    } catch (err) {
      throw {
        code: 'E2001',
        message: err.message || 'Tool execution failed',
        stepId: step.id,
        recoverable: false,
        details: { error: err.toString() }
      };
    }
    
    timings[step.id] = Date.now() - startTime;
  }
  
  // Get final result
  const lastStepId = pipeline.steps[pipeline.steps.length - 1]?.id;
  const finalResult = results[lastStepId];
  
  return {
    result: finalResult,
    intermediates: results,
    timings
  };
}

async function resolveInput(inputSpec, inputData, files, previousResults) {
  switch (inputSpec.type) {
    case 'upload':
      // Check for specific fileId first (multi-file support)
      if (inputSpec.fileId && files[inputSpec.fileId]) {
        const file = files[inputSpec.fileId];
        return {
          type: detectType(file.mimetype),
          data: file.buffer,
          mimeType: file.mimetype,
          fileId: inputSpec.fileId
        };
      }
      // Legacy: check for stepId
      if (inputSpec.stepId && files[inputSpec.stepId]) {
        const file = files[inputSpec.stepId];
        return {
          type: detectType(file.mimetype),
          data: file.buffer,
          mimeType: file.mimetype
        };
      }
      // Fall through to use inputData (first/default file)
      if (inputData.file) {
        return {
          type: detectType(inputData.file.mimetype),
          data: inputData.file.buffer,
          mimeType: inputData.file.mimetype
        };
      }
      return null;
      
    case 'url':
      const url = inputSpec.url;
      if (!url) return null;
      try {
        const response = await fetch(url);
        const buffer = Buffer.from(await response.arrayBuffer());
        const contentType = response.headers.get('content-type') || 'application/octet-stream';
        return {
          type: detectType(contentType),
          data: buffer,
          mimeType: contentType
        };
      } catch (err) {
        throw {
          code: 'E5001',
          message: `Failed to fetch URL: ${err.message}`,
          recoverable: true
        };
      }
      
    case 'text':
      return {
        type: 'text',
        data: inputSpec.value || inputData.text || ''
      };
    
    case 'multi-upload':
      // Collect all images from specified file IDs
      const imageInputs = [];
      for (const fileId of (inputSpec.fileIds || [])) {
        const file = files[fileId];
        if (file) {
          imageInputs.push({
            type: detectType(file.mimetype),
            data: file.buffer,
            mimeType: file.mimetype
          });
        }
      }
      if (imageInputs.length === 0) {
        return null;
      }
      return {
        type: 'image',
        images: imageInputs,
        data: imageInputs[0]?.data // For fallback compatibility
      };
      
    case 'previous':
      if (inputSpec.stepIndex !== undefined) {
        const stepIds = Object.keys(previousResults);
        const stepId = stepIds[inputSpec.stepIndex];
        return previousResults[stepId] || null;
      }
      // Return most recent result
      const ids = Object.keys(previousResults);
      return previousResults[ids[ids.length - 1]] || null;
      
    default:
      return null;
  }
}

function detectType(mimeType) {
  if (!mimeType) return 'binary';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('text/') || mimeType === 'application/json') return 'text';
  return 'binary';
}

export function validatePipeline(pipeline) {
  const errors = [];
  
  if (!pipeline.steps || pipeline.steps.length === 0) {
    errors.push({
      code: 'E3001',
      message: 'Pipeline must have at least one step',
      recoverable: true
    });
    return { valid: false, errors };
  }
  
  for (let i = 0; i < pipeline.steps.length; i++) {
    const step = pipeline.steps[i];
    
    // Check tool exists
    const [category, name] = step.tool.split('/');
    const toolDef = getToolDefinition(category, name);
    
    if (!toolDef) {
      errors.push({
        code: 'E2001',
        message: `Unknown tool: ${step.tool}`,
        stepId: step.id,
        recoverable: false
      });
      continue;
    }
    
    // Check required params
    for (const param of toolDef.params) {
      if (param.required && (step.params?.[param.name] === undefined)) {
        errors.push({
          code: 'E1002',
          message: `Missing required parameter: ${param.name}`,
          stepId: step.id,
          field: param.name,
          recoverable: true
        });
      }
    }
  }
  
  return {
    valid: errors.length === 0,
    errors
  };
}
