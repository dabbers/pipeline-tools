// Pipeline Tools Server
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import { getToolDefinition, getAllTools } from './pipeline.js';
const TOOL_REGISTRY = getAllTools();
import { executePipeline, validatePipeline } from './pipeline.js';
import { createShare, getShare, getShareStats } from './shares.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 8000;

// Middleware
if (process.versions.electron) {
  app.use((req, res, next) => {
    const host = '127.0.0.1:' + req.socket.localPort;
    if (req.headers.host !== host || (req.headers.origin && req.headers.origin !== 'http://' + host)) return res.sendStatus(403);
    next();
  });
} else app.use(cors());
for (const asset of ['index.esm.browser.js','pdfium.wasm'])
  app.get('/'+asset,(_,res)=>res.sendFile(path.resolve(__dirname,'../node_modules/@hyzyla/pdfium/dist',asset)));
app.get('/countries.json', (_,res)=>res.sendFile(path.resolve(__dirname,'../node_modules/world-atlas/countries-110m.json')));
app.get('/topojson.js', (_,res)=>res.sendFile(path.resolve(__dirname,'../node_modules/topojson-client/dist/topojson-client.min.js')));
app.get('/pako.min.js', (_, res) => res.sendFile(path.resolve(__dirname, '../node_modules/pako/dist/pako.min.js')));
app.use(express.json({ limit: '100mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// File upload handling with size limits
const MAX_VIDEO_SIZE = 500 * 1024 * 1024; // 500MB
const MAX_IMAGE_SIZE = 10 * 1024 * 1024;  // 10MB
const MAX_OTHER_SIZE = 100 * 1024 * 1024; // 100MB for other files

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: MAX_VIDEO_SIZE }, // Allow up to 500MB (videos)
  fileFilter: (req, file, cb) => {
    // Check file size based on type
    // Note: We can't check size in fileFilter, so we validate after upload
    cb(null, true);
  }
});

// Middleware to validate file sizes after upload
const validateFileSize = (req, res, next) => {
  const files = req.files || (req.file ? [req.file] : []);
  
  for (const file of files) {
    const isVideo = file.mimetype?.startsWith('video/');
    const isImage = file.mimetype?.startsWith('image/');
    
    if (isVideo && file.size > MAX_VIDEO_SIZE) {
      return res.status(413).json({
        success: false,
        errors: [{
          code: 'E1010',
          message: `Video file too large. Maximum size is 500MB, got ${(file.size / (1024 * 1024)).toFixed(1)}MB`,
          recoverable: false
        }]
      });
    }
    
    if (isImage && file.size > MAX_IMAGE_SIZE) {
      return res.status(413).json({
        success: false,
        errors: [{
          code: 'E1011',
          message: `Image file too large. Maximum size is 10MB, got ${(file.size / (1024 * 1024)).toFixed(1)}MB`,
          recoverable: false
        }]
      });
    }
    
    if (!isVideo && !isImage && file.size > MAX_OTHER_SIZE) {
      return res.status(413).json({
        success: false,
        errors: [{
          code: 'E1012',
          message: `File too large. Maximum size is 100MB, got ${(file.size / (1024 * 1024)).toFixed(1)}MB`,
          recoverable: false
        }]
      });
    }
  }
  
  next();
};

// API Routes

// List all tools
app.get('/api/tools', (req, res) => {
  res.json({ categories: getAllTools(), desktop: !!process.versions.electron });
});

// List tools by category
app.get('/api/tools/:category', (req, res) => {
  const tools = TOOL_REGISTRY[req.params.category];
  if (!tools) {
    return res.status(404).json({ error: 'Category not found' });
  }
  res.json({ tools });
});

// Get single tool definition
app.get('/api/tools/:category/:name', (req, res) => {
  const tool = getToolDefinition(req.params.category, req.params.name);
  if (!tool) {
    return res.status(404).json({ error: 'Tool not found' });
  }
  res.json(tool);
});

// Validate pipeline
app.post('/api/pipeline/validate', (req, res) => {
  const { pipeline } = req.body;
  if (!pipeline) {
    return res.status(400).json({ error: 'Pipeline is required' });
  }
  const result = validatePipeline(pipeline);
  res.json(result);
});

// Execute pipeline
app.post('/api/pipeline/execute', upload.any(), validateFileSize, async (req, res) => {
  try {
    let pipeline;
    let options = {};
    
    // Parse pipeline from form data or JSON body
    if (req.body.pipeline) {
      pipeline = typeof req.body.pipeline === 'string' 
        ? JSON.parse(req.body.pipeline) 
        : req.body.pipeline;
    }
    
    if (req.body.options) {
      options = typeof req.body.options === 'string'
        ? JSON.parse(req.body.options)
        : req.body.options;
    }
    
    if (!pipeline) {
      return res.status(400).json({
        success: false,
        errors: [{ code: 'E1001', message: 'Pipeline is required' }]
      });
    }
    
    // Validate pipeline
    const validation = validatePipeline(pipeline);
    if (!validation.valid) {
      return res.status(400).json({
        success: false,
        errors: validation.errors
      });
    }
    
    // Prepare files map
    const files = {};
    if (req.files) {
      for (const file of req.files) {
        files[file.fieldname] = file;
      }
    }
    
    // Prepare input data
    // For backward compatibility, also check for 'file' or 'input' fields
    const defaultFile = files['file'] || files['input'] || req.files?.[0];
    const inputData = {
      file: defaultFile,
      files: files, // Pass all files for multi-file support
      text: req.body.text || req.body.inputText
    };
    
    // Execute
    const startTime = Date.now();
    const result = await executePipeline(pipeline, inputData, files);
    const totalTime = Date.now() - startTime;
    
    // Format response
    const response = {
      success: true,
      result: formatResult(result.result),
      timing: {
        total: totalTime,
        steps: result.timings
      }
    };
    
    if (options.returnIntermediates) {
      response.intermediates = {};
      for (const [stepId, stepResult] of Object.entries(result.intermediates)) {
        response.intermediates[stepId] = formatResult(stepResult);
      }
    }
    
    res.json(response);
    
  } catch (err) {
    console.error('Pipeline execution error:', err);
    res.status(500).json({
      success: false,
      errors: [err.code ? err : {
        code: 'E2001',
        message: err.message || 'Pipeline execution failed',
        recoverable: false
      }]
    });
  }
});

// Execute single tool
app.post('/api/tools/:category/:name/execute', upload.single('file'), validateFileSize, async (req, res) => {
  try {
    const { category, name } = req.params;
    const toolDef = getToolDefinition(category, name);
    
    if (!toolDef) {
      return res.status(404).json({ error: 'Tool not found' });
    }
    
    // Build a single-step pipeline
    const pipeline = {
      version: '1.0',
      steps: [{
        id: 'single',
        tool: `${category}/${name}`,
        params: typeof req.body.params === 'string' ? JSON.parse(req.body.params) : req.body.params || {},
        input: { type: req.file ? 'upload' : 'text' }
      }]
    };
    
    const inputData = {
      file: req.file,
      text: req.body.input || req.body.text
    };
    
    const result = await executePipeline(pipeline, inputData, {});
    
    res.json({
      success: true,
      result: formatResult(result.result)
    });
    
  } catch (err) {
    console.error('Tool execution error:', err);
    res.status(500).json({
      success: false,
      error: err.message || 'Tool execution failed'
    });
  }
});

// Share API - Create a share
app.post('/api/share', (req, res) => {
  try {
    const { pipeline, inputType, inputUrl, inputText, autoExecute } = req.body;
    
    if (!pipeline) {
      return res.status(400).json({ error: 'Pipeline is required' });
    }
    
    // Validate pipeline structure
    const validation = validatePipeline(pipeline);
    if (!validation.valid) {
      return res.status(400).json({
        error: 'Invalid pipeline',
        details: validation.errors
      });
    }
    
    if (pipeline.steps.some(s => getToolDefinition(...s.tool.split('/')).params.some(p => p.secret))) {
      return res.status(400).json({ error: 'Pipelines containing passwords cannot be shared' });
    }
    const result = createShare(pipeline, {
      inputType,
      inputUrl,
      inputText,
      autoExecute
    });
    
    res.json({
      success: true,
      id: result.id,
      url: `/s/${result.id}`
    });
  } catch (err) {
    console.error('Share creation error:', err);
    res.status(500).json({ error: 'Failed to create share' });
  }
});

// Share API - Get a share
app.get('/api/share/:id', (req, res) => {
  try {
    const share = getShare(req.params.id);
    
    if (!share) {
      return res.status(404).json({ error: 'Share not found' });
    }
    
    res.json({
      success: true,
      share
    });
  } catch (err) {
    console.error('Share retrieval error:', err);
    res.status(500).json({ error: 'Failed to retrieve share' });
  }
});

// Share stats (for monitoring)
app.get('/api/share-stats', (req, res) => {
  try {
    const stats = getShareStats();
    res.json({ success: true, stats });
  } catch (err) {
    res.status(500).json({ error: 'Failed to get stats' });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

function formatResult(result) {
  if (!result) return null;
  
  const formatted = {
    type: result.type,
    extension: result.extension,
    mimeType: result.mimeType
  };
  
  if (result.type === 'text') {
    formatted.data = result.data;
  } else if (result.data instanceof Uint8Array) {
    formatted.data = Buffer.from(result.data).toString('base64');
  } else if (result.data) {
    formatted.data = result.data;
  }
  
  return formatted;
}

// Serve the app for share URLs (short links)
app.get('/s/:id', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Also serve the app for /pipeline routes (backward compatibility with query param shares)
app.get('/pipeline', (req, res) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

// Start server
export const server = app.listen(process.versions.electron ? 0 : PORT, process.versions.electron ? '127.0.0.1' : '0.0.0.0', () => {
  console.log(`Pipeline Tools server running on http://localhost:${server.address().port}`);
});
