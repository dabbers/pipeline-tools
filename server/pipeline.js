// Pipeline execution engine
import { textTools } from './tools/text-tools.js';
import { imageTools, stackImages } from './tools/image-tools.js';
import { videoTools } from './tools/video-tools.js';
import { pdfTools } from './tools/pdf-tools.js';
import { jsonTools, setExecutePipeline } from './tools/json-tools.js';
import { getToolDefinition } from './tools/registry.js';

const toolExecutors = {
  text: textTools,
  image: imageTools,
  video: videoTools,
  pdf: pdfTools,
  json: jsonTools
};

// Wire up the execute function for json-pipeline tools
setExecutePipeline((p, i, f) => executePipeline(p, i, f));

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
      
      // For multi-input tools, currentInput should already have the correct structure
      // from resolveInput (with 'images' or 'files' array populated)
      result = await executor(currentInput, step.params || {});
      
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
      // Collect all inputs from specified IDs, or ALL uploaded files if none specified
      // IDs can be file IDs (e.g., 'file1') or step references (e.g., 'step:step-123')
      const allFileInputs = [];
      const imageFileInputs = [];
      const inputIdsToUse = inputSpec.fileIds && inputSpec.fileIds.length > 0 
        ? inputSpec.fileIds 
        : Object.keys(files);
      
      for (const inputId of inputIdsToUse) {
        let fileInput = null;
        
        // Check if this is a step reference
        if (inputId.startsWith('step:')) {
          const stepId = inputId.substring(5); // Remove 'step:' prefix
          const stepResult = previousResults[stepId];
          if (stepResult) {
            fileInput = {
              type: stepResult.type,
              data: stepResult.data,
              mimeType: stepResult.mimeType,
              sourceStepId: stepId
            };
          }
        } else {
          // Regular file reference
          const file = files[inputId];
          if (file) {
            const fileType = detectType(file.mimetype);
            fileInput = {
              type: fileType,
              data: file.buffer,
              mimeType: file.mimetype,
              fileId: inputId
            };
          }
        }
        
        if (fileInput) {
          allFileInputs.push(fileInput);
          if (fileInput.type === 'image') {
            imageFileInputs.push(fileInput);
          }
        }
      }
      
      if (allFileInputs.length === 0) {
        return null;
      }
      
      // Return object with both 'files' (all files) and 'images' (image files only)
      // Tools can use whichever is appropriate
      return {
        type: imageFileInputs.length > 0 ? 'image' : 'multi',
        files: allFileInputs,
        images: imageFileInputs,
        data: allFileInputs[0]?.data // For fallback compatibility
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
