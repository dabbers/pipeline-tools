import { referencesFor } from './reference.js';
import { executeBatch } from './batch.js';
import { register, parameters } from './components.js';

export function createEngine(catalog, toolExecutors, components, { allowUrl = false } = {}) {
  register(catalog, toolExecutors, components);
  for (const tools of Object.values(catalog)) {
    for (const t of tools) t.references = referencesFor(t.category + '/' + t.name);
  }
  const getToolDefinition = (category, name) =>
    Object.hasOwn(catalog, category) && catalog[category].find(tool => tool.name === name);
  return { executePipeline, validatePipeline, getToolDefinition, getAllTools: () => catalog };

  async function executePipeline(pipeline, inputData, files = {}) {
    if (pipeline.batch) return executeBatch(pipeline, files, executePipeline);
    const results = Object.create(null);
    const timings = Object.create(null);
    let currentInput = null;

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
      if (!currentInput || step.input.type !== 'previous' || step.input.stepIndex !== undefined) {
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
        // Native decoders can interpret strings as filesystem paths.
        for (const item of currentInput.files ?? [currentInput]) {
          if (!toolDef.inputTypes.includes(item.type) && !toolDef.inputTypes.includes('binary')) {
            throw Error(step.tool + ' cannot accept ' + item.type);
          }
          if (item.type !== 'text' && typeof item.data === 'string') throw Error('Expected binary data');
        }

        // For multi-input tools, currentInput should already have the correct structure
        // from resolveInput (with 'images' or 'files' array populated)
        if (currentInput.type === 'text' && typeof currentInput.data !== 'string' && !currentInput.files && category !== 'files' && !toolDef.inputTypes.includes('binary')) {
          currentInput = { ...currentInput, data: new TextDecoder().decode(currentInput.data) };
        }
        const result = await executor(currentInput, parameters(toolDef, step.params));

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
        if (!allowUrl) throw Error('URL inputs disabled');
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
                name: file.originalname,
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
    if (mimeType.split(';')[0] === 'application/pdf') return 'pdf';
    if (mimeType.startsWith('video/')) return 'video';
    if (mimeType.startsWith('image/')) return 'image';
    if (mimeType.startsWith('audio/')) return 'audio';
    if (mimeType.startsWith('text/') || mimeType === 'application/json') return 'text';
    return 'binary';
  }

  function validatePipeline(pipeline) {
    const errors = [];

    if (!Array.isArray(pipeline?.steps) || pipeline.steps.length === 0) {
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

      try {
        parameters(toolDef, step.params);
      } catch (error) {
        errors.push({ code: 'E1002', message: error.message, stepId: step.id, recoverable: true });
      }
    }
    return { valid: !errors.length, errors };
  }
}
