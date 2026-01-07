// Pipeline Tools - Frontend Application

class PipelineApp {
  constructor() {
    this.pipeline = {
      version: '1.0',
      steps: []
    };
    this.tools = {};
    this.inputType = 'upload';
    this.inputFile = null;
    this.inputUrl = '';
    this.inputText = '';
    this.lastResult = null;
    
    this.init();
  }

  async init() {
    await this.loadTools();
    this.setupEventListeners();
    this.loadFromUrl();
  }

  async loadTools() {
    try {
      const response = await fetch('/api/tools');
      const data = await response.json();
      this.tools = data.categories;
    } catch (err) {
      console.error('Failed to load tools:', err);
    }
  }

  setupEventListeners() {
    // Tab switching
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', (e) => this.switchTab(e.target.dataset.tab));
    });

    // File upload
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');
    
    dropZone.addEventListener('click', () => fileInput.click());
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('dragover');
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      if (e.dataTransfer.files.length) {
        this.handleFileSelect(e.dataTransfer.files[0]);
      }
    });
    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) {
        this.handleFileSelect(e.target.files[0]);
      }
    });

    // URL input
    document.getElementById('fetchUrl').addEventListener('click', () => this.fetchUrl());
    document.getElementById('urlInput').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') this.fetchUrl();
    });

    // Text input
    const textInput = document.getElementById('textInput');
    textInput.addEventListener('input', () => this.handleTextInput());

    // Add step
    document.getElementById('addStepBtn').addEventListener('click', () => this.showToolModal());

    // Execute
    document.getElementById('executeBtn').addEventListener('click', () => this.executePipeline());

    // Output actions
    document.getElementById('downloadBtn').addEventListener('click', () => this.downloadResult());
    document.getElementById('copyBtn').addEventListener('click', () => this.copyResult());
    document.getElementById('useAsInputBtn').addEventListener('click', () => this.useResultAsInput());

    // Share
    document.getElementById('shareBtn').addEventListener('click', () => this.showShareModal());
    document.getElementById('copyShareLink').addEventListener('click', () => this.copyShareLink());

    // Help
    document.getElementById('helpBtn').addEventListener('click', () => {
      document.getElementById('helpModal').classList.remove('hidden');
    });

    // Modal close buttons
    document.querySelectorAll('.modal-close').forEach(btn => {
      btn.addEventListener('click', () => {
        btn.closest('.modal').classList.add('hidden');
      });
    });

    // Close modals on backdrop click
    document.querySelectorAll('.modal').forEach(modal => {
      modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.classList.add('hidden');
      });
    });

    // Tool search
    document.getElementById('toolSearch').addEventListener('input', (e) => {
      this.filterTools(e.target.value);
    });
  }

  switchTab(tab) {
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.tab-content').forEach(content => {
      content.classList.toggle('active', content.id === `${tab}-tab`);
    });
    this.inputType = tab;
  }

  handleFileSelect(file) {
    this.inputFile = file;
    this.inputType = 'upload';
    
    const preview = document.getElementById('filePreview');
    preview.classList.remove('hidden');
    
    let previewHtml = `
      <div class="file-info">
        <span class="file-icon">${this.getFileIcon(file.type)}</span>
        <div class="file-details">
          <h4>${file.name}</h4>
          <span>${this.formatFileSize(file.size)} • ${file.type || 'unknown'}</span>
        </div>
      </div>
    `;
    
    // Add media preview
    if (file.type.startsWith('image/')) {
      const url = URL.createObjectURL(file);
      previewHtml += `<img src="${url}" alt="Preview">`;
    } else if (file.type.startsWith('video/')) {
      const url = URL.createObjectURL(file);
      previewHtml += `<video src="${url}" controls></video>`;
    }
    
    preview.innerHTML = previewHtml;
  }

  async fetchUrl() {
    const url = document.getElementById('urlInput').value.trim();
    if (!url) return;
    
    this.inputUrl = url;
    this.inputType = 'url';
    
    const preview = document.getElementById('urlPreview');
    preview.classList.remove('hidden');
    preview.innerHTML = `<p>URL set: ${url}</p>`;
    
    // Try to preview if it's an image
    if (url.match(/\.(jpg|jpeg|png|gif|webp)$/i)) {
      preview.innerHTML += `<img src="${url}" alt="Preview" onerror="this.style.display='none'">`;
    }
  }

  handleTextInput() {
    const text = document.getElementById('textInput').value;
    this.inputText = text;
    this.inputType = 'text';
    
    document.getElementById('charCount').textContent = `${text.length} chars`;
    document.getElementById('byteCount').textContent = `${new Blob([text]).size} bytes`;
  }

  getFileIcon(mimeType) {
    if (!mimeType) return '📄';
    if (mimeType.startsWith('video/')) return '🎬';
    if (mimeType.startsWith('image/')) return '🖼️';
    if (mimeType.startsWith('audio/')) return '🎵';
    if (mimeType.includes('json')) return '📋';
    return '📄';
  }

  formatFileSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  showToolModal(insertIndex = null) {
    this.insertIndex = insertIndex;
    const modal = document.getElementById('toolModal');
    const toolList = document.getElementById('toolList');
    const compatibleHint = document.getElementById('compatibleHint');
    
    // Determine compatible input types (what the new step must accept)
    let compatibleInputTypes = null;
    // Determine required output type (what the new step must produce)
    let requiredOutputType = null;
    
    // Check what comes before the insertion point
    const prevStepIndex = insertIndex !== null ? insertIndex - 1 : this.pipeline.steps.length - 1;
    
    if (prevStepIndex >= 0) {
      // There's a step before - new step must accept its output
      const prevStep = this.pipeline.steps[prevStepIndex];
      const [cat, name] = prevStep.tool.split('/');
      const toolDef = this.tools[cat]?.find(t => t.name === name);
      if (toolDef) {
        compatibleInputTypes = [toolDef.outputType];
      }
    } else {
      // No step before - new step must accept the input type
      if (this.inputType === 'text') {
        compatibleInputTypes = ['text'];
      } else if (this.inputFile) {
        compatibleInputTypes = [this.getInputDataType()];
      }
    }
    
    // Check what comes after the insertion point (only for insertions, not appends)
    if (insertIndex !== null && insertIndex < this.pipeline.steps.length) {
      const nextStep = this.pipeline.steps[insertIndex];
      const [cat, name] = nextStep.tool.split('/');
      const toolDef = this.tools[cat]?.find(t => t.name === name);
      if (toolDef) {
        requiredOutputType = toolDef.inputTypes;
      }
    }
    
    // Build hint text
    let hintParts = [];
    if (compatibleInputTypes) {
      hintParts.push(`Input: ${compatibleInputTypes.join(' | ')}`);
    }
    if (requiredOutputType) {
      hintParts.push(`Output: ${requiredOutputType.join(' | ')}`);
    }
    compatibleHint.textContent = hintParts.length ? `Must accept: ${hintParts.join(' • ')}` : '';
    
    // Render tool list
    toolList.innerHTML = '';
    for (const [category, tools] of Object.entries(this.tools)) {
      const categoryDiv = document.createElement('div');
      categoryDiv.className = 'tool-category';
      categoryDiv.dataset.category = category;
      
      categoryDiv.innerHTML = `<h4>${category}</h4>`;
      
      for (const tool of tools) {
        // Check input compatibility: tool must accept what the previous step outputs
        const inputCompatible = !compatibleInputTypes || tool.inputTypes.some(t => compatibleInputTypes.includes(t));
        // Check output compatibility: tool must output what the next step accepts
        const outputCompatible = !requiredOutputType || requiredOutputType.includes(tool.outputType);
        const isCompatible = inputCompatible && outputCompatible;
        const changesType = tool.outputType !== tool.inputTypes[0];
        
        const toolDiv = document.createElement('div');
        toolDiv.className = `tool-item ${isCompatible ? '' : 'incompatible'}`;
        toolDiv.dataset.tool = `${category}/${tool.name}`;
        toolDiv.innerHTML = `
          <h5>${tool.name}${changesType ? `<span class="type-change">→ ${tool.outputType}</span>` : ''}</h5>
          <p>${tool.description}</p>
        `;
        
        if (isCompatible) {
          toolDiv.addEventListener('click', () => this.addStep(category, tool));
        }
        
        categoryDiv.appendChild(toolDiv);
      }
      
      toolList.appendChild(categoryDiv);
    }
    
    document.getElementById('toolSearch').value = '';
    modal.classList.remove('hidden');
  }

  filterTools(query) {
    const lowerQuery = query.toLowerCase();
    document.querySelectorAll('.tool-item').forEach(item => {
      const text = item.textContent.toLowerCase();
      item.style.display = text.includes(lowerQuery) ? '' : 'none';
    });
    document.querySelectorAll('.tool-category').forEach(cat => {
      const hasVisible = Array.from(cat.querySelectorAll('.tool-item')).some(i => i.style.display !== 'none');
      cat.style.display = hasVisible ? '' : 'none';
    });
  }

  addStep(category, tool) {
    const step = {
      id: `step-${Date.now()}`,
      tool: `${category}/${tool.name}`,
      params: {},
      input: { type: 'previous' }
    };
    
    // Set default params
    for (const param of tool.params) {
      if (param.default !== undefined) {
        step.params[param.name] = param.default;
      }
    }
    
    if (this.insertIndex !== null) {
      this.pipeline.steps.splice(this.insertIndex, 0, step);
    } else {
      this.pipeline.steps.push(step);
    }
    
    this.renderPipeline();
    document.getElementById('toolModal').classList.add('hidden');
  }

  renderPipeline() {
    const container = document.getElementById('pipelineSteps');
    container.innerHTML = '';
    
    if (this.pipeline.steps.length === 0) {
      container.innerHTML = '<p class="placeholder-text">Add tools to build your pipeline</p>';
      return;
    }
    
    this.pipeline.steps.forEach((step, index) => {
      // Add insert button before each step
      const insertBtn = document.createElement('button');
      insertBtn.className = 'insert-step-btn';
      insertBtn.innerHTML = '+ Insert Step';
      insertBtn.title = 'Insert a step here';
      insertBtn.addEventListener('click', () => this.showToolModal(index));
      container.appendChild(insertBtn);
      
      const [category, name] = step.tool.split('/');
      const toolDef = this.tools[category]?.find(t => t.name === name);
      
      const stepDiv = document.createElement('div');
      stepDiv.className = 'pipeline-step';
      stepDiv.dataset.stepId = step.id;
      
      stepDiv.innerHTML = `
        <div class="step-header">
          <div class="step-title">
            <span class="step-number">${index + 1}</span>
            <span>${name}</span>
          </div>
          <div class="step-actions">
            <button class="move-up" title="Move up">↑</button>
            <button class="move-down" title="Move down">↓</button>
            <button class="delete-step" title="Delete">×</button>
          </div>
        </div>
        <div class="step-content">
          ${this.renderParams(step, toolDef)}
          <div class="step-type-indicator">
            ${toolDef?.inputTypes.join(' | ')} → ${toolDef?.outputType}
          </div>
        </div>
      `;
      
      // Event listeners
      stepDiv.querySelector('.step-header').addEventListener('click', (e) => {
        if (!e.target.closest('.step-actions')) {
          stepDiv.querySelector('.step-content').classList.toggle('collapsed');
        }
      });
      
      stepDiv.querySelector('.delete-step').addEventListener('click', () => {
        this.pipeline.steps = this.pipeline.steps.filter(s => s.id !== step.id);
        this.renderPipeline();
      });
      
      stepDiv.querySelector('.move-up').addEventListener('click', () => {
        if (index > 0) {
          [this.pipeline.steps[index - 1], this.pipeline.steps[index]] = 
            [this.pipeline.steps[index], this.pipeline.steps[index - 1]];
          this.renderPipeline();
        }
      });
      
      stepDiv.querySelector('.move-down').addEventListener('click', () => {
        if (index < this.pipeline.steps.length - 1) {
          [this.pipeline.steps[index], this.pipeline.steps[index + 1]] = 
            [this.pipeline.steps[index + 1], this.pipeline.steps[index]];
          this.renderPipeline();
        }
      });
      
      // Param change listeners
      stepDiv.querySelectorAll('input, select').forEach(input => {
        input.addEventListener('change', (e) => {
          let value = e.target.value;
          if (e.target.type === 'number') value = parseFloat(value);
          if (e.target.type === 'checkbox') value = e.target.checked;
          step.params[e.target.dataset.param] = value;
        });
      });
      
      container.appendChild(stepDiv);
    });
  }

  renderParams(step, toolDef) {
    if (!toolDef || toolDef.params.length === 0) {
      return '<p class="placeholder-text">No parameters</p>';
    }
    
    return toolDef.params.map(param => {
      const value = step.params[param.name] ?? param.default ?? '';
      let input;
      
      switch (param.type) {
        case 'select':
          const options = param.options.map(opt => 
            `<option value="${opt}" ${value === opt ? 'selected' : ''}>${opt}</option>`
          ).join('');
          input = `<select data-param="${param.name}">${options}</select>`;
          break;
        case 'boolean':
          input = `<input type="checkbox" data-param="${param.name}" ${value ? 'checked' : ''}>`;
          break;
        case 'number':
          input = `<input type="number" data-param="${param.name}" value="${value}" 
            ${param.min !== undefined ? `min="${param.min}"` : ''}
            ${param.max !== undefined ? `max="${param.max}"` : ''}>`;
          break;
        default:
          input = `<input type="text" data-param="${param.name}" value="${value}">`;
      }
      
      return `
        <div class="param-group">
          <label>${param.name}${param.required ? ' *' : ''}</label>
          ${input}
        </div>
      `;
    }).join('');
  }

  getInputDataType() {
    if (this.inputType === 'text') return 'text';
    if (this.inputFile) {
      const mime = this.inputFile.type;
      if (mime.startsWith('video/')) return 'video';
      if (mime.startsWith('image/')) return 'image';
      if (mime.startsWith('audio/')) return 'audio';
    }
    return 'binary';
  }

  async executePipeline() {
    if (this.pipeline.steps.length === 0) {
      alert('Add at least one step to the pipeline');
      return;
    }
    
    const executeBtn = document.getElementById('executeBtn');
    executeBtn.disabled = true;
    executeBtn.textContent = 'Executing...';
    
    try {
      const formData = new FormData();
      
      // Set input based on first step
      if (this.pipeline.steps.length > 0) {
        this.pipeline.steps[0].input = { type: this.inputType };
        if (this.inputType === 'url') {
          this.pipeline.steps[0].input.url = this.inputUrl;
        } else if (this.inputType === 'text') {
          this.pipeline.steps[0].input.value = this.inputText;
        }
      }
      
      formData.append('pipeline', JSON.stringify(this.pipeline));
      formData.append('options', JSON.stringify({
        returnIntermediates: document.getElementById('showIntermediates').checked
      }));
      
      if (this.inputType === 'upload' && this.inputFile) {
        formData.append('file', this.inputFile);
      } else if (this.inputType === 'text') {
        formData.append('text', this.inputText);
      }
      
      const response = await fetch('/api/pipeline/execute', {
        method: 'POST',
        body: formData
      });
      
      const result = await response.json();
      
      if (result.success) {
        this.lastResult = result.result;
        this.displayResult(result.result);
        
        if (result.intermediates) {
          this.displayIntermediates(result.intermediates, result.timing?.steps);
        }
        
        document.getElementById('outputActions').classList.remove('hidden');
      } else {
        this.displayError(result.errors);
      }
    } catch (err) {
      console.error('Execution error:', err);
      this.displayError([{ message: err.message }]);
    } finally {
      executeBtn.disabled = false;
      executeBtn.textContent = '▶ Execute Pipeline';
    }
  }

  displayResult(result) {
    const outputArea = document.getElementById('outputArea');
    
    if (!result) {
      outputArea.innerHTML = '<p class="placeholder-text">No output</p>';
      return;
    }
    
    switch (result.type) {
      case 'text':
        outputArea.innerHTML = `<pre>${this.escapeHtml(result.data)}</pre>`;
        break;
      case 'image':
        outputArea.innerHTML = `<img src="data:${result.mimeType || 'image/png'};base64,${result.data}">`;
        break;
      case 'video':
        outputArea.innerHTML = `<video controls src="data:${result.mimeType || 'video/mp4'};base64,${result.data}"></video>`;
        break;
      case 'audio':
        outputArea.innerHTML = `<audio controls src="data:${result.mimeType || 'audio/mpeg'};base64,${result.data}"></audio>`;
        break;
      default:
        outputArea.innerHTML = `<pre>${result.data}</pre>`;
    }
  }

  displayIntermediates(intermediates, timings) {
    const panel = document.getElementById('intermediatesPanel');
    const container = document.getElementById('intermediatesContainer');
    
    panel.classList.remove('hidden');
    container.innerHTML = '';
    
    for (const [stepId, result] of Object.entries(intermediates)) {
      const step = this.pipeline.steps.find(s => s.id === stepId);
      const stepDiv = document.createElement('div');
      stepDiv.className = 'intermediate-step';
      
      const timing = timings?.[stepId] ? `<span class="timing-badge">${timings[stepId]}ms</span>` : '';
      
      stepDiv.innerHTML = `<h4>${step?.tool || stepId} ${timing}</h4>`;
      
      const preview = document.createElement('div');
      if (result.type === 'text') {
        preview.innerHTML = `<pre>${this.escapeHtml(result.data.substring(0, 500))}${result.data.length > 500 ? '...' : ''}</pre>`;
      } else if (result.type === 'image') {
        preview.innerHTML = `<img src="data:${result.mimeType};base64,${result.data}" style="max-height: 100px">`;
      } else {
        preview.innerHTML = `<p>${result.type} data (${result.data?.length || 0} bytes)</p>`;
      }
      
      stepDiv.appendChild(preview);
      container.appendChild(stepDiv);
    }
  }

  displayError(errors) {
    const outputArea = document.getElementById('outputArea');
    outputArea.innerHTML = errors.map(err => `
      <div class="error-message">
        <strong>${err.code || 'Error'}:</strong> ${err.message}
        ${err.stepId ? `<br><small>Step: ${err.stepId}</small>` : ''}
        ${err.suggestion ? `<br><small>Suggestion: ${err.suggestion}</small>` : ''}
      </div>
    `).join('');
  }

  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  downloadResult() {
    if (!this.lastResult) return;
    
    let blob, filename;
    
    if (this.lastResult.type === 'text') {
      blob = new Blob([this.lastResult.data], { type: 'text/plain' });
      filename = 'output.txt';
    } else {
      const binary = atob(this.lastResult.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      blob = new Blob([bytes], { type: this.lastResult.mimeType });
      
      const ext = this.lastResult.mimeType?.split('/')[1] || 'bin';
      filename = `output.${ext}`;
    }
    
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  copyResult() {
    if (!this.lastResult) return;
    
    let text;
    if (this.lastResult.type === 'text') {
      text = this.lastResult.data;
    } else {
      text = `data:${this.lastResult.mimeType};base64,${this.lastResult.data}`;
    }
    
    navigator.clipboard.writeText(text).then(() => {
      const btn = document.getElementById('copyBtn');
      btn.textContent = 'Copied!';
      setTimeout(() => btn.textContent = 'Copy', 1500);
    });
  }

  useResultAsInput() {
    if (!this.lastResult) return;
    
    if (this.lastResult.type === 'text') {
      this.switchTab('text');
      document.getElementById('textInput').value = this.lastResult.data;
      this.inputText = this.lastResult.data;
      this.handleTextInput();
    } else {
      // Convert base64 to file
      const binary = atob(this.lastResult.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: this.lastResult.mimeType });
      const file = new File([blob], `input.${this.lastResult.mimeType?.split('/')[1] || 'bin'}`, {
        type: this.lastResult.mimeType
      });
      
      this.switchTab('upload');
      this.handleFileSelect(file);
    }
    
    // Clear pipeline for new input
    this.pipeline.steps = [];
    this.renderPipeline();
  }

  showShareModal() {
    const modal = document.getElementById('shareModal');
    this.updateShareUrl();
    modal.classList.remove('hidden');
    
    document.getElementById('includeInput').addEventListener('change', () => this.updateShareUrl());
    document.getElementById('autoExecute').addEventListener('change', () => this.updateShareUrl());
  }

  updateShareUrl() {
    const includeInput = document.getElementById('includeInput').checked;
    const autoExecute = document.getElementById('autoExecute').checked;
    
    // Encode pipeline
    const pipelineJson = JSON.stringify(this.pipeline);
    const compressed = pako.deflate(pipelineJson);
    const encoded = btoa(String.fromCharCode.apply(null, compressed))
      .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    
    let url = `${window.location.origin}/pipeline?p=${encoded}`;
    
    if (includeInput) {
      url += `&i=${this.inputType}`;
      if (this.inputType === 'url' && this.inputUrl) {
        url += `&u=${encodeURIComponent(this.inputUrl)}`;
      } else if (this.inputType === 'text' && this.inputText) {
        url += `&t=${encodeURIComponent(this.inputText)}`;
      }
    }
    
    if (autoExecute) {
      url += '&run=1';
    }
    
    document.getElementById('shareUrl').value = url;
  }

  copyShareLink() {
    const url = document.getElementById('shareUrl').value;
    navigator.clipboard.writeText(url).then(() => {
      const btn = document.getElementById('copyShareLink');
      btn.textContent = 'Copied!';
      setTimeout(() => btn.textContent = 'Copy Link', 1500);
    });
  }

  loadFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get('p');
    
    if (encoded) {
      try {
        // Decode pipeline
        const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const binary = atob(padded);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const json = pako.inflate(bytes, { to: 'string' });
        this.pipeline = JSON.parse(json);
        this.renderPipeline();
        
        // Load input
        const inputType = params.get('i');
        if (inputType === 'url' && params.get('u')) {
          this.switchTab('url');
          document.getElementById('urlInput').value = params.get('u');
          this.inputUrl = params.get('u');
        } else if (inputType === 'text' && params.get('t')) {
          this.switchTab('text');
          document.getElementById('textInput').value = params.get('t');
          this.inputText = params.get('t');
          this.handleTextInput();
        }
        
        // Auto-execute
        if (params.get('run') === '1') {
          setTimeout(() => this.executePipeline(), 500);
        }
      } catch (err) {
        console.error('Failed to load pipeline from URL:', err);
      }
    }
  }
}

// Initialize app
const app = new PipelineApp();
