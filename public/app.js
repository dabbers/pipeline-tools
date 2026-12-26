// Pipeline Tools - Frontend Application

class PipelineApp {
  constructor() {
    this.pipeline = {
      version: '1.0',
      steps: []
    };
    this.tools = {};
    this.inputType = 'upload';
    this.inputFiles = new Map(); // Map of fileId -> {file, id, name}
    this.nextFileId = 1;
    this.insertIndex = null;
    this.inputUrl = '';
    this.inputText = '';
    this.lastResult = null;
    this.syncDebounceTimer = null;
    
    this.init();
  }

  async init() {
    await this.loadTools();
    this.setupEventListeners();
    installWorkbench(this);
    if (!window.localTools) this.loadFromUrl();
  }

  async loadTools() {
    try {
      const data = window.localTools?.catalog ?? await (await fetch('/api/tools')).json();
      this.tools = data.categories;
      if (data.desktop) {
        document.querySelector('[data-tab=url]').hidden = true;
        document.querySelector('#shareBtn').hidden = true;
      }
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
        this.handleFilesSelect(Array.from(e.dataTransfer.files));
      }
    });
    fileInput.addEventListener('change', (e) => {
      if (e.target.files.length) {
        this.handleFilesSelect(Array.from(e.target.files));
        e.target.value = ''; // Reset so same file can be selected again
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

    // New Pipeline (clear all)
    document.getElementById('newPipelineBtn').addEventListener('click', () => this.clearAll());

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

  handleFilesSelect(files) {
    const maxVideoSize = 500 * 1024 * 1024; // 500MB
    const maxImageSize = 10 * 1024 * 1024;  // 10MB
    
    for (const file of files) {
      // Check file size limits
      if (file.type.startsWith('video/') && file.size > maxVideoSize) {
        alert(`Video file "${file.name}" is too large. Maximum size is 500MB. Your file is ${this.formatFileSize(file.size)}.`);
        continue;
      }
      if (file.type.startsWith('image/') && file.size > maxImageSize) {
        alert(`Image file "${file.name}" is too large. Maximum size is 10MB. Your file is ${this.formatFileSize(file.size)}.`);
        continue;
      }
      
      const fileId = `file${this.nextFileId++}`;
      this.inputFiles.set(fileId, {
        id: fileId,
        file: file,
        name: file.name,
        objectUrl: URL.createObjectURL(file)
      });
    }
    
    this.inputType = 'upload';
    this.renderFileList();
    this.renderPipeline();
  }

  renderFileList() {
    const container = document.getElementById('fileList');
    container.innerHTML = '';
    
    for (const [fileId, fileData] of this.inputFiles) {
      const file = fileData.file;
      const item = document.createElement('div');
      item.className = 'file-list-item';
      item.dataset.fileId = fileId;
      
      let thumbnailHtml = '';
      if (file.type.startsWith('image/')) {
        thumbnailHtml = `<img class="file-thumbnail" src="${fileData.objectUrl}" alt="">`;
      }
      
      item.innerHTML = `
        ${thumbnailHtml || `<span class="file-icon">${this.getFileIcon(file.type)}</span>`}
        <div class="file-details">
          <h4>${this.escapeHtml(file.name)}</h4>
          <span>${this.formatFileSize(file.size)} • ${file.type || 'unknown'}</span>
        </div>
        <span class="file-id">${fileId}</span>
        <div class="file-actions">
          <button class="remove-file" title="Remove">×</button>
        </div>
      `;
      
      item.querySelector('.remove-file').addEventListener('click', (e) => {
        e.stopPropagation();
        this.removeFile(fileId);
      });
      
      container.appendChild(item);
    }
  }

  removeFile(fileId) {
    const fileData = this.inputFiles.get(fileId);
    if (fileData?.objectUrl) {
      URL.revokeObjectURL(fileData.objectUrl);
    }
    this.inputFiles.delete(fileId);
    this.renderFileList();
    this.renderPipeline();
  }

  async fetchUrl() {
    const url = document.getElementById('urlInput').value.trim();
    if (!url) return;
    
    this.inputUrl = url;
    this.inputType = 'url';
    
    const preview = document.getElementById('urlPreview');
    preview.classList.remove('hidden');
    preview.textContent = 'URL set: ' + url;
    this.syncToUrl(true);
  }

  handleTextInput() {
    const text = document.getElementById('textInput').value;
    this.inputText = text;
    this.inputType = 'text';
    
    document.getElementById('charCount').textContent = `${text.length} chars`;
    document.getElementById('byteCount').textContent = `${new Blob([text]).size} bytes`;
    
    this.syncToUrl(); // Debounced for typing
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
    }
    // Note: When inserting at position 0 (no previous step), we don't constrain by input type
    // because the user can change the pipeline input to match whatever tool they choose.
    // We only constrain by what the next step requires.
    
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
      const text = item.dataset.tool + ' ' + item.textContent.toLowerCase();
      item.style.display = text.includes(lowerQuery) ? '' : 'none';
    });
    document.querySelectorAll('.tool-category').forEach(cat => {
      const hasVisible = Array.from(cat.querySelectorAll('.tool-item')).some(i => i.style.display !== 'none');
      cat.style.display = hasVisible ? '' : 'none';
    });
  }

  addStep(category, tool) {
    // Determine input type - use multi-upload for multiInput tools
    const inputType = tool.multiInput ? 'multi-upload' : 'previous';
    
    const step = {
      id: `step-${Date.now()}`,
      tool: `${category}/${tool.name}`,
      params: {},
      input: { type: inputType }
    };
    
    // For multi-input tools, default to ALL available inputs (files + previous step outputs)
    if (tool.multiInput) {
      const fileIds = Array.from(this.inputFiles.keys());
      
      // Determine the index where this step will be inserted
      const targetIndex = this.insertIndex !== null ? this.insertIndex : this.pipeline.steps.length;
      
      // Add previous step outputs that match the input type
      for (let i = 0; i < targetIndex; i++) {
        const prevStep = this.pipeline.steps[i];
        const [prevCategory, prevName] = prevStep.tool.split('/');
        const prevToolDef = this.tools[prevCategory]?.find(t => t.name === prevName);
        if (prevToolDef && tool.inputTypes.includes(prevToolDef.outputType)) {
          fileIds.push(`step:${prevStep.id}`);
        }
      }
      
      step.input.fileIds = fileIds;
    }
    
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
    this.syncToUrl(true);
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
            <span>${this.escapeHtml(name)}</span>
          </div>
          <div class="step-actions">
            <button class="move-up" title="Move up">↑</button>
            <button class="move-down" title="Move down">↓</button>
            <button class="delete-step" title="Delete">×</button>
          </div>
        </div>
        <div class="step-content">
          ${this.renderParams(step, toolDef, index)}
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
        this.syncToUrl(true);
      });
      
      stepDiv.querySelector('.move-up').addEventListener('click', () => {
        if (index > 0) {
          [this.pipeline.steps[index - 1], this.pipeline.steps[index]] = 
            [this.pipeline.steps[index], this.pipeline.steps[index - 1]];
          this.renderPipeline();
          this.syncToUrl(true);
        }
      });
      
      stepDiv.querySelector('.move-down').addEventListener('click', () => {
        if (index < this.pipeline.steps.length - 1) {
          [this.pipeline.steps[index], this.pipeline.steps[index + 1]] = 
            [this.pipeline.steps[index + 1], this.pipeline.steps[index]];
          this.renderPipeline();
          this.syncToUrl(true);
        }
      });
      
      // Param change listeners
      stepDiv.querySelectorAll('input, select, textarea').forEach(input => {
        input.addEventListener('change', (e) => {
          // Handle input file selector (single file)
          if (e.target.dataset.inputFile !== undefined) {
            if (!step.input) step.input = { type: 'upload' };
            step.input.fileId = e.target.value || undefined;
            return;
          }
          
          // Handle multi-file checkboxes
          if (e.target.dataset.multiFile !== undefined) {
            if (!step.input) step.input = { type: 'multi-upload', fileIds: [] };
            step.input.type = 'multi-upload';
            if (!step.input.fileIds) step.input.fileIds = [];
            
            const fileId = e.target.dataset.multiFile;
            if (e.target.checked) {
              // Add to selected files (at the end)
              if (!step.input.fileIds.includes(fileId)) {
                step.input.fileIds.push(fileId);
              }
            } else {
              // Remove from selected files
              step.input.fileIds = step.input.fileIds.filter(id => id !== fileId);
            }
            this.syncToUrl(true);
            return;
          }
          
          let value = e.target.value;
          if (e.target.type === 'number') value = parseFloat(value);
          if (e.target.type === 'checkbox') value = e.target.checked;
          step.params[e.target.dataset.param] = value;
          this.syncToUrl(true);
        });
      });
      
      container.appendChild(stepDiv);
    });
  }

  renderParams(step, toolDef, stepIndex) {
    let html = '';
    
    // For multi-input tools, show file selector for selecting multiple files AND previous step outputs
    if (toolDef?.multiInput) {
      // Collect all available inputs: uploaded files + previous step outputs
      const availableInputs = [];
      
      // Add uploaded files
      if (this.inputType === 'upload' && this.inputFiles.size > 0) {
        for (const [id, data] of this.inputFiles.entries()) {
          availableInputs.push({
            id: id,
            label: `${data.name} (${id})`,
            type: 'file'
          });
        }
      }
      
      // Add previous step outputs (only steps before current one)
      for (let i = 0; i < stepIndex; i++) {
        const prevStep = this.pipeline.steps[i];
        const [prevCategory, prevName] = prevStep.tool.split('/');
        const prevToolDef = this.tools[prevCategory]?.find(t => t.name === prevName);
        // Only include if the output type matches input type (image for image tools)
        if (prevToolDef && toolDef.inputTypes.includes(prevToolDef.outputType)) {
          availableInputs.push({
            id: `step:${prevStep.id}`,
            label: `Step ${i + 1} output (${prevName})`,
            type: 'step',
            stepId: prevStep.id,
            stepIndex: i
          });
        }
      }
      
      if (availableInputs.length > 0) {
        // For multi-input tools, default to ALL inputs selected if none specified
        const allInputIds = availableInputs.map(inp => inp.id);
        const selectedInputs = step.input?.fileIds?.length > 0 ? step.input.fileIds : allInputIds;
        
        const inputCheckboxes = availableInputs.map(inp => {
          const checked = selectedInputs.includes(inp.id) ? 'checked' : '';
          const icon = inp.type === 'step' ? '⚡' : '📄';
          return `
            <label class="file-checkbox">
              <input type="checkbox" data-multi-file="${inp.id}" ${checked}>
              <span class="file-checkbox-label">${icon} ${this.escapeHtml(inp.label)}</span>
            </label>
          `;
        }).join('');
        
        html += `
          <div class="param-group multi-file-select">
            <label>Select Inputs (first checked = top layer)</label>
            <div class="file-checkboxes">
              ${inputCheckboxes}
            </div>
            <small class="file-order-hint">Check in desired order (first = top layer, last = bottom)</small>
          </div>
        `;
      }
    }
    // For first step with single-input tools, show file selector if there are multiple files
    else if (stepIndex === 0 && this.inputType === 'upload' && this.inputFiles.size > 1) {
      const currentFileId = step.input?.fileId || '';
      const fileOptions = Array.from(this.inputFiles.entries()).map(([id, data]) => 
        `<option value="${id}" ${currentFileId === id ? 'selected' : ''}>${this.escapeHtml(data.name)} (${id})</option>`
      ).join('');
      
      html += `
        <div class="param-group">
          <label>Input File</label>
          <select data-input-file>
            <option value="">First file (default)</option>
            ${fileOptions}
          </select>
        </div>
      `;
    }
    
    if (!toolDef || toolDef.params.length === 0) {
      return html + (html ? '' : '<p class="placeholder-text">No parameters</p>');
    }
    
    html += toolDef.params.map(param => {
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
          input = `<input type="number" data-param="${param.name}" value="${this.escapeHtml(value).replaceAll('"', '&quot;')}"
            ${param.min !== undefined ? `min="${param.min}"` : ''}
            ${param.max !== undefined ? `max="${param.max}"` : ''}>`;
          break;
        default:
          input = param.multiline ? `<textarea class="text-input" data-param="${param.name}">${this.escapeHtml(value)}</textarea>` :
            `<input type="${param.secret ? 'password' : 'text'}" autocomplete="off" data-param="${param.name}" value="${this.escapeHtml(value).replaceAll('"', '&quot;')}">`;
      }
      
      return `
        <div class="param-group">
          <label>${param.name}${param.required ? ' *' : ''}</label>
          ${input}
        </div>
      `;
    }).join('');
    
    return html;
  }

  getInputDataType(fileId = null) {
    if (this.inputType === 'text') return 'text';
    
    // Get the specific file or the first one
    let file = null;
    if (fileId && this.inputFiles.has(fileId)) {
      file = this.inputFiles.get(fileId).file;
    } else if (this.inputFiles.size > 0) {
      file = this.inputFiles.values().next().value.file;
    }
    
    if (file) {
      const mime = file.type;
      if (mime === 'application/pdf') return 'pdf';
      if (mime.startsWith('text/') || mime === 'application/json') return 'text';
      if (mime.startsWith('video/')) return 'video';
      if (mime.startsWith('image/')) return 'image';
      if (mime.startsWith('audio/')) return 'audio';
    }
    return 'binary';
  }

  getFileIds() {
    return Array.from(this.inputFiles.keys());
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
        const existingInput = this.pipeline.steps[0].input || {};
        // Preserve 'multi-upload' type if already set (for multi-file tools like PDF create)
        const inputType = existingInput.type === 'multi-upload' ? 'multi-upload' : this.inputType;
        this.pipeline.steps[0].input = { ...existingInput, type: inputType };
        if (inputType === 'url') {
          this.pipeline.steps[0].input.url = this.inputUrl;
        } else if (inputType === 'text') {
          this.pipeline.steps[0].input.value = this.inputText;
        } else if (inputType === 'upload' && this.inputFiles.size > 0) {
          // Default to first file if not specified
          if (!this.pipeline.steps[0].input.fileId) {
            const firstFileId = this.inputFiles.keys().next().value;
            this.pipeline.steps[0].input.fileId = firstFileId;
          }
        }
        // For multi-upload, ensure fileIds is set
        if (inputType === 'multi-upload' && (!existingInput.fileIds || existingInput.fileIds.length === 0)) {
          // Default to all files if none selected
          this.pipeline.steps[0].input.fileIds = Array.from(this.inputFiles.keys());
        }
      }
      
      this.pipeline.batch = this.inputType==='upload' && document.getElementById('batchMode').checked;
      formData.append('pipeline', JSON.stringify(this.pipeline));
      formData.append('options', JSON.stringify({
        returnIntermediates: document.getElementById('showIntermediates').checked
      }));
      
      // Append all files with their IDs as field names
      if (this.inputType === 'upload') {
        for (const [fileId, fileData] of this.inputFiles) {
          formData.append(fileId, fileData.file);
        }
      } else if (this.inputType === 'text') {
        formData.append('text', this.inputText);
      }
      
      const result = window.localTools
        ? await window.localTools.execute(formData)
        : await (await fetch('/api/pipeline/execute', { method: 'POST', body: formData })).json();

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
      case 'pdf':
        outputArea.innerHTML = `<embed src="data:application/pdf;base64,${result.data}" type="application/pdf" width="100%" height="500px" />
          <p class="pdf-fallback">If the PDF doesn't display, <a href="data:application/pdf;base64,${result.data}" download="output.pdf">click here to download</a></p>`;
        break;
      default:
        outputArea.textContent = `Download ${result.mimeType || "binary"} result below.`;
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
        <strong>${err.code || 'Error'}:</strong> ${this.escapeHtml(err.message)}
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

  async downloadResult() {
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
      
      const ext = this.lastResult.extension || ({ 'audio/mp4':'m4a', 'video/x-m4v':'m4v', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':'docx', 'audio/mpeg': 'mp3', 'video/quicktime': 'mov', 'video/x-matroska': 'mkv' })[this.lastResult.mimeType]
        || this.lastResult.mimeType?.split('/')[1] || 'bin';
      filename = `output.${ext === 'octet-stream' ? 'bin' : ext}`;
    }
    
    if (window.localTools) {
      try { await window.localTools.save(blob, filename); }
      catch (error) { this.displayError([error]); }
      return;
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
      const file = new File([blob], `output.${this.lastResult.mimeType?.split('/')[1] || 'bin'}`, {
        type: this.lastResult.mimeType
      });
      
      this.switchTab('upload');
      // Clear existing files and add the result as input
      this.clearFiles();
      this.handleFilesSelect([file]);
    }
    
    // Clear pipeline for new input
    this.pipeline.steps = [];
    this.renderPipeline();
  }

  clearFiles() {
    for (const [fileId, fileData] of this.inputFiles) {
      if (fileData.objectUrl) {
        URL.revokeObjectURL(fileData.objectUrl);
      }
    }
    this.inputFiles.clear();
    this.renderFileList();
    this.renderPipeline();
  }

  clearAll() {
    document.getElementById('batchMode').checked=false;
    // Clear pipeline steps
    this.pipeline.steps = [];
    this.renderPipeline();

    // Clear all input files
    this.clearFiles();

    // Clear URL input
    this.inputUrl = '';
    document.getElementById('urlInput').value = '';
    document.getElementById('urlPreview').classList.add('hidden');
    document.getElementById('urlPreview').innerHTML = '';

    // Clear text input
    this.inputText = '';
    document.getElementById('textInput').value = '';
    document.getElementById('charCount').textContent = '0 chars';
    document.getElementById('byteCount').textContent = '0 bytes';

    // Reset to upload tab
    this.switchTab('upload');

    // Clear output
    this.lastResult = null;
    document.getElementById('outputArea').innerHTML = '<p class="placeholder-text">Execute the pipeline to see results</p>';
    document.getElementById('outputActions').classList.add('hidden');

    // Clear intermediates
    document.getElementById('intermediatesPanel').classList.add('hidden');
    document.getElementById('intermediatesContainer').innerHTML = '';

    // Clear URL params
    history.replaceState(null, '', window.location.pathname);
  }

  privatePipeline() {
    return this.pipeline.steps.some(step => {
      const [category, name] = step.tool.split('/');
      return this.tools[category]?.find(t => t.name === name)?.params.some(p => p.secret);
    });
  }

  showShareModal() {
    if (this.privatePipeline()) return alert('Pipelines containing passwords cannot be shared.');
    const modal = document.getElementById('shareModal');
    modal.classList.remove('hidden');
    
    // Reset state
    document.getElementById('shareUrl').value = '';
    document.getElementById('copyShareLink').textContent = 'Create Share Link';
    document.getElementById('copyShareLink').disabled = false;
    this.shareCreated = false;
    
    // Remove old listeners and add new ones
    const includeInput = document.getElementById('includeInput');
    const autoExecute = document.getElementById('autoExecute');
    
    includeInput.onchange = () => { this.shareCreated = false; document.getElementById('copyShareLink').textContent = 'Create Share Link'; };
    autoExecute.onchange = () => { this.shareCreated = false; document.getElementById('copyShareLink').textContent = 'Create Share Link'; };
  }

  async createShareLink() {
    const includeInput = document.getElementById('includeInput').checked;
    const autoExecute = document.getElementById('autoExecute').checked;
    
    const payload = {
      pipeline: this.pipeline,
      autoExecute
    };
    
    if (includeInput) {
      payload.inputType = this.inputType;
      if (this.inputType === 'url' && this.inputUrl) {
        payload.inputUrl = this.inputUrl;
      } else if (this.inputType === 'text' && this.inputText) {
        payload.inputText = this.inputText;
      }
    }
    
    try {
      const response = await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      const data = await response.json();
      
      if (data.success) {
        const url = `${window.location.origin}${data.url}`;
        document.getElementById('shareUrl').value = url;
        this.shareCreated = true;
        return url;
      } else {
        throw new Error(data.error || 'Failed to create share');
      }
    } catch (err) {
      console.error('Failed to create share:', err);
      alert('Failed to create share link: ' + err.message);
      return null;
    }
  }

  async copyShareLink() {
    const btn = document.getElementById('copyShareLink');
    
    if (!this.shareCreated) {
      // Create the share first
      btn.textContent = 'Creating...';
      btn.disabled = true;
      
      const url = await this.createShareLink();
      
      btn.disabled = false;
      
      if (!url) {
        btn.textContent = 'Create Share Link';
        return;
      }
    }
    
    const url = document.getElementById('shareUrl').value;
    try {
      await navigator.clipboard.writeText(url);
      btn.textContent = 'Copied!';
      setTimeout(() => btn.textContent = 'Copy Link', 1500);
    } catch (err) {
      // Fallback: select the text for manual copy
      document.getElementById('shareUrl').select();
      btn.textContent = 'Copy Link';
    }
  }

  // Sync current state to browser URL (debounced)
  syncToUrl(immediate = false) {
    if (window.localTools) return;
    // Clear any pending sync
    if (this.syncDebounceTimer) {
      clearTimeout(this.syncDebounceTimer);
    }
    
    if (this.privatePipeline()) {
      history.replaceState(null, '', location.pathname);
      return;
    }
    const doSync = () => {
      // Build URL params
      const params = new URLSearchParams();
      
      // Only encode pipeline if there are steps
      if (this.pipeline.steps.length > 0) {
        const pipelineJson = JSON.stringify(this.pipeline);
        const compressed = pako.deflate(pipelineJson);
        const encoded = btoa(String.fromCharCode.apply(null, compressed))
          .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        params.set('p', encoded);
      }
      
      // Include input info
      if (this.inputType === 'url' && this.inputUrl) {
        params.set('i', 'url');
        params.set('u', this.inputUrl);
      } else if (this.inputType === 'text' && this.inputText) {
        params.set('i', 'text');
        params.set('t', this.inputText);
      }
      
      // Update URL without reload
      const newUrl = params.toString() 
        ? `${window.location.pathname}?${params.toString()}`
        : window.location.pathname;
      
      history.replaceState(null, '', newUrl);
    };
    
    if (immediate) {
      doSync();
    } else {
      // Debounce for text input
      this.syncDebounceTimer = setTimeout(doSync, 300);
    }
  }

  async loadFromUrl() {
    // Check for short share URL: /s/:id
    const shareMatch = window.location.pathname.match(/^\/s\/([a-zA-Z0-9]+)$/);
    
    if (shareMatch) {
      const shareId = shareMatch[1];
      try {
        const response = await fetch(`/api/share/${shareId}`);
        const data = await response.json();
        
        if (data.success && data.share) {
          const share = data.share;
          this.pipeline = share.pipeline;
          this.renderPipeline();
          
          // Load input
          if (share.inputType === 'url' && share.inputUrl) {
            this.switchTab('url');
            document.getElementById('urlInput').value = share.inputUrl;
            this.inputUrl = share.inputUrl;
          } else if (share.inputType === 'text' && share.inputText) {
            this.switchTab('text');
            document.getElementById('textInput').value = share.inputText;
            this.inputText = share.inputText;
            this.handleTextInput();
          }
          
          // Auto-execute
          if (share.autoExecute) {
            setTimeout(() => this.executePipeline(), 500);
          }
        } else {
          console.error('Share not found');
          alert('This shared pipeline was not found or has expired.');
        }
      } catch (err) {
        console.error('Failed to load share:', err);
      }
      return;
    }
    
    // Legacy: Check for query param encoded pipeline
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
