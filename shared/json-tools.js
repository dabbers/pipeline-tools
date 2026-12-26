import { Buffer } from 'buffer';
// JSON manipulation tools
import pako from 'pako';

// Will be set by the pipeline module to avoid circular imports
let executePipelineFn = null;

export function setExecutePipeline(fn) {
  executePipelineFn = fn;
}

/**
 * Get a value at a JSON path
 * Path syntax: "key.nested.array[0].field" or "$['key with spaces']"
 */
function getPath(obj, path) {
  if (!path || path === '.' || path === '$') return obj;
  
  // Parse path into parts
  const parts = parsePath(path);
  let current = obj;
  
  for (const part of parts) {
    if (current === null || current === undefined) {
      throw new Error(`Cannot access '${part}' of null/undefined`);
    }
    if (typeof part === 'number') {
      if (!Array.isArray(current)) {
        throw new Error(`Cannot use array index on non-array at '${part}'`);
      }
      current = current[part];
    } else {
      current = current[part];
    }
  }
  
  return current;
}

/**
 * Set a value at a JSON path, returning a new object
 */
function setPath(obj, path, value) {
  if (!path || path === '.' || path === '$') return value;
  
  const parts = parsePath(path);
  return setPathRecursive(obj, parts, 0, value);
}

function setPathRecursive(obj, parts, index, value) {
  if (index === parts.length) return value;
  
  const part = parts[index];
  const isArrayIndex = typeof part === 'number';
  
  // Clone the current level
  let current;
  if (obj === null || obj === undefined) {
    current = isArrayIndex ? [] : {};
  } else if (Array.isArray(obj)) {
    current = [...obj];
  } else if (typeof obj === 'object') {
    current = { ...obj };
  } else {
    throw new Error(`Cannot set property '${part}' on primitive value`);
  }
  
  current[part] = setPathRecursive(current[part], parts, index + 1, value);
  return current;
}

/**
 * Delete a value at a JSON path, returning a new object
 */
function deletePath(obj, path) {
  if (!path || path === '.' || path === '$') return undefined;
  
  const parts = parsePath(path);
  return deletePathRecursive(obj, parts, 0);
}

function deletePathRecursive(obj, parts, index) {
  if (obj === null || obj === undefined) return obj;
  if (index === parts.length) return undefined;
  
  const part = parts[index];
  const isLast = index === parts.length - 1;
  
  if (Array.isArray(obj)) {
    const current = [...obj];
    if (isLast) {
      current.splice(part, 1);
    } else {
      current[part] = deletePathRecursive(current[part], parts, index + 1);
    }
    return current;
  } else if (typeof obj === 'object') {
    const current = { ...obj };
    if (isLast) {
      delete current[part];
    } else {
      current[part] = deletePathRecursive(current[part], parts, index + 1);
    }
    return current;
  }
  
  return obj;
}

/**
 * Parse a JSON path string into parts
 * Supports: key.nested, array[0], $['key with spaces']
 */
function parsePath(path) {
  const parts = [];
  let i = 0;
  
  // Skip leading $ or .
  if (path[0] === '$') i++;
  if (path[i] === '.') i++;
  
  while (i < path.length) {
    if (path[i] === '[') {
      // Array index or bracket notation
      i++;
      if (path[i] === "'" || path[i] === '"') {
        // Quoted key: ['key'] or ["key"]
        const quote = path[i];
        i++;
        let key = '';
        while (i < path.length && path[i] !== quote) {
          if (path[i] === '\\' && i + 1 < path.length) {
            i++;
            key += path[i];
          } else {
            key += path[i];
          }
          i++;
        }
        i++; // skip closing quote
        i++; // skip closing bracket
        parts.push(key);
      } else {
        // Array index: [0]
        let numStr = '';
        while (i < path.length && path[i] !== ']') {
          numStr += path[i];
          i++;
        }
        i++; // skip closing bracket
        parts.push(parseInt(numStr, 10));
      }
    } else if (path[i] === '.') {
      i++;
    } else {
      // Regular key
      let key = '';
      while (i < path.length && path[i] !== '.' && path[i] !== '[') {
        key += path[i];
        i++;
      }
      if (key) parts.push(key);
    }
  }
  
  return parts;
}

/**
 * Apply a transformation to a value at a path
 */
function transformAtPath(obj, path, transformFn) {
  const value = getPath(obj, path);
  const transformed = transformFn(value);
  return setPath(obj, path, transformed);
}

export const jsonTools = {
  // Get value at path
  'json-get': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path || '$';
    const value = getPath(obj, path);
    return { type: 'text', data: JSON.stringify(value, null, 2) };
  },

  // Set value at path
  'json-set': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    if (!path) throw new Error('Path is required');
    
    let value;
    if (params.valueType === 'json') {
      value = JSON.parse(params.value);
    } else if (params.valueType === 'number') {
      value = Number(params.value);
    } else if (params.valueType === 'boolean') {
      value = params.value === 'true';
    } else if (params.valueType === 'null') {
      value = null;
    } else {
      value = params.value;
    }
    
    const result = setPath(obj, path, value);
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Delete value at path
  'json-delete': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    if (!path) throw new Error('Path is required');
    const result = deletePath(obj, path);
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Parse string at path as JSON
  'json-parse-at': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    if (!path) throw new Error('Path is required');
    
    const result = transformAtPath(obj, path, (value) => {
      if (typeof value !== 'string') {
        throw new Error(`Value at path is not a string, got ${typeof value}`);
      }
      return JSON.parse(value);
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Stringify value at path to JSON string
  'json-stringify-at': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    if (!path) throw new Error('Path is required');
    
    const result = transformAtPath(obj, path, (value) => {
      return JSON.stringify(value);
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Transform value at path: convert types
  'json-transform': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    if (!path) throw new Error('Path is required');
    const operation = params.operation || 'toString';
    
    const result = transformAtPath(obj, path, (value) => {
      switch (operation) {
        case 'toString':
          return String(value);
        case 'toNumber':
          const num = Number(value);
          if (isNaN(num)) throw new Error(`Cannot convert to number: ${value}`);
          return num;
        case 'toBoolean':
          if (value === 'true' || value === true || value === 1) return true;
          if (value === 'false' || value === false || value === 0) return false;
          return Boolean(value);
        case 'toArray':
          if (Array.isArray(value)) return value;
          return [value];
        case 'parseJSON':
          if (typeof value !== 'string') throw new Error('Value must be a string to parse');
          return JSON.parse(value);
        case 'stringifyJSON':
          return JSON.stringify(value);
        case 'keys':
          if (typeof value !== 'object' || value === null) throw new Error('Value must be an object');
          return Object.keys(value);
        case 'values':
          if (typeof value !== 'object' || value === null) throw new Error('Value must be an object');
          return Object.values(value);
        case 'entries':
          if (typeof value !== 'object' || value === null) throw new Error('Value must be an object');
          return Object.entries(value);
        case 'length':
          if (Array.isArray(value)) return value.length;
          if (typeof value === 'string') return value.length;
          if (typeof value === 'object' && value !== null) return Object.keys(value).length;
          throw new Error('Value must be array, string, or object');
        case 'flatten':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return value.flat(params.depth || 1);
        case 'unique':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return [...new Set(value.map(v => typeof v === 'object' ? JSON.stringify(v) : v))]
            .map(v => { try { return JSON.parse(v); } catch { return v; } });
        case 'sort':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return [...value].sort((a, b) => {
            if (typeof a === 'number' && typeof b === 'number') return a - b;
            return String(a).localeCompare(String(b));
          });
        case 'reverse':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return [...value].reverse();
        case 'first':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return value[0];
        case 'last':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return value[value.length - 1];
        case 'sum':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return value.reduce((a, b) => a + Number(b), 0);
        case 'join':
          if (!Array.isArray(value)) throw new Error('Value must be an array');
          return value.join(params.delimiter || ',');
        case 'split':
          if (typeof value !== 'string') throw new Error('Value must be a string');
          return value.split(params.delimiter || ',');
        case 'trim':
          if (typeof value !== 'string') throw new Error('Value must be a string');
          return value.trim();
        case 'uppercase':
          if (typeof value !== 'string') throw new Error('Value must be a string');
          return value.toUpperCase();
        case 'lowercase':
          if (typeof value !== 'string') throw new Error('Value must be a string');
          return value.toLowerCase();
        default:
          throw new Error(`Unknown operation: ${operation}`);
      }
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Map over array at path
  'json-map': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    const extractPath = params.extractPath || '';
    
    const result = transformAtPath(obj, path, (value) => {
      if (!Array.isArray(value)) throw new Error('Value at path must be an array');
      
      return value.map(item => {
        if (extractPath) {
          return getPath(item, extractPath);
        }
        return item;
      });
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Filter array at path
  'json-filter': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path;
    const filterPath = params.filterPath || '';
    const operator = params.operator || 'exists';
    const compareValue = params.compareValue;
    
    const result = transformAtPath(obj, path, (value) => {
      if (!Array.isArray(value)) throw new Error('Value at path must be an array');
      
      return value.filter(item => {
        let itemValue = filterPath ? getPath(item, filterPath) : item;
        
        switch (operator) {
          case 'exists':
            return itemValue !== undefined && itemValue !== null;
          case 'notExists':
            return itemValue === undefined || itemValue === null;
          case 'equals':
            if (typeof itemValue === 'object') {
              return JSON.stringify(itemValue) === compareValue;
            }
            return String(itemValue) === compareValue;
          case 'notEquals':
            if (typeof itemValue === 'object') {
              return JSON.stringify(itemValue) !== compareValue;
            }
            return String(itemValue) !== compareValue;
          case 'contains':
            return String(itemValue).includes(compareValue);
          case 'startsWith':
            return String(itemValue).startsWith(compareValue);
          case 'endsWith':
            return String(itemValue).endsWith(compareValue);
          case 'gt':
            return Number(itemValue) > Number(compareValue);
          case 'gte':
            return Number(itemValue) >= Number(compareValue);
          case 'lt':
            return Number(itemValue) < Number(compareValue);
          case 'lte':
            return Number(itemValue) <= Number(compareValue);
          case 'matches':
            return new RegExp(compareValue).test(String(itemValue));
          case 'isType':
            if (compareValue === 'array') return Array.isArray(itemValue);
            if (compareValue === 'null') return itemValue === null;
            return typeof itemValue === compareValue;
          default:
            return true;
        }
      });
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Merge objects
  'json-merge': async (input, params) => {
    const obj = JSON.parse(input.data);
    const mergeData = JSON.parse(params.mergeWith || '{}');
    const deep = params.deep !== false;
    
    const result = deep ? deepMerge(obj, mergeData) : { ...obj, ...mergeData };
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Rename key
  'json-rename': async (input, params) => {
    const obj = JSON.parse(input.data);
    const oldPath = params.oldPath;
    const newKey = params.newKey;
    if (!oldPath || !newKey) throw new Error('Both oldPath and newKey are required');
    
    // Get the value at oldPath
    const value = getPath(obj, oldPath);
    
    // Delete old path
    let result = deletePath(obj, oldPath);
    
    // Determine new path (sibling of old path)
    const parts = parsePath(oldPath);
    parts.pop();
    const parentPath = parts.length ? parts.map((p, i) => 
      typeof p === 'number' ? `[${p}]` : (i === 0 ? p : `.${p}`)
    ).join('') : '';
    const newPath = parentPath ? `${parentPath}.${newKey}` : newKey;
    
    // Set new path
    result = setPath(result, newPath, value);
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Pick specific keys
  'json-pick': async (input, params) => {
    const obj = JSON.parse(input.data);
    const keys = (params.keys || '').split(',').map(k => k.trim()).filter(Boolean);
    
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new Error('Input must be an object');
    }
    
    const result = {};
    for (const key of keys) {
      if (key in obj) {
        result[key] = obj[key];
      }
    }
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Omit specific keys
  'json-omit': async (input, params) => {
    const obj = JSON.parse(input.data);
    const keys = (params.keys || '').split(',').map(k => k.trim()).filter(Boolean);
    
    if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
      throw new Error('Input must be an object');
    }
    
    const result = { ...obj };
    for (const key of keys) {
      delete result[key];
    }
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Group array by key
  'json-group-by': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path || '$';
    const groupBy = params.groupBy;
    if (!groupBy) throw new Error('groupBy path is required');
    
    const result = transformAtPath(obj, path, (value) => {
      if (!Array.isArray(value)) throw new Error('Value at path must be an array');
      
      const groups = {};
      for (const item of value) {
        const key = String(getPath(item, groupBy));
        if (!groups[key]) groups[key] = [];
        groups[key].push(item);
      }
      return groups;
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Wrap value in object or array
  'json-wrap': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path || '$';
    const wrapType = params.wrapType || 'object';
    const key = params.key || 'value';
    
    const result = transformAtPath(obj, path, (value) => {
      if (wrapType === 'array') {
        return [value];
      } else {
        return { [key]: value };
      }
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Unwrap value from object or array
  'json-unwrap': async (input, params) => {
    const obj = JSON.parse(input.data);
    const path = params.path || '$';
    const key = params.key;
    const index = params.index;
    
    const result = transformAtPath(obj, path, (value) => {
      if (Array.isArray(value)) {
        const idx = index !== undefined ? index : 0;
        return value[idx];
      } else if (typeof value === 'object' && value !== null) {
        if (key) return value[key];
        const keys = Object.keys(value);
        if (keys.length === 1) return value[keys[0]];
        throw new Error('Object has multiple keys, specify which to unwrap');
      }
      throw new Error('Value must be array or object');
    });
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Flatten nested structure
  'json-flatten-keys': async (input, params) => {
    const obj = JSON.parse(input.data);
    const delimiter = params.delimiter || '.';
    const maxDepth = params.maxDepth || Infinity;
    
    function flattenObj(o, prefix = '', depth = 0) {
      const result = {};
      
      for (const [key, value] of Object.entries(o)) {
        const newKey = prefix ? `${prefix}${delimiter}${key}` : key;
        
        if (value !== null && typeof value === 'object' && !Array.isArray(value) && depth < maxDepth) {
          Object.assign(result, flattenObj(value, newKey, depth + 1));
        } else {
          result[newKey] = value;
        }
      }
      
      return result;
    }
    
    const result = flattenObj(obj);
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Unflatten dotted keys to nested structure
  'json-unflatten-keys': async (input, params) => {
    const obj = JSON.parse(input.data);
    const delimiter = params.delimiter || '.';
    
    const result = {};
    
    for (const [key, value] of Object.entries(obj)) {
      const parts = key.split(delimiter);
      let current = result;
      
      for (let i = 0; i < parts.length - 1; i++) {
        if (!(parts[i] in current)) {
          current[parts[i]] = {};
        }
        current = current[parts[i]];
      }
      
      current[parts[parts.length - 1]] = value;
    }
    
    return { type: 'text', data: JSON.stringify(result, null, 2) };
  },

  // Extract paths from JSON to show structure
  'json-paths': async (input, params) => {
    const obj = JSON.parse(input.data);
    const includeValues = params.includeValues !== false;
    const paths = [];
    
    function extract(o, path = '$') {
      if (o === null) {
        paths.push({ path, type: 'null', value: includeValues ? null : undefined });
      } else if (Array.isArray(o)) {
        paths.push({ path, type: 'array', length: o.length });
        o.forEach((item, i) => extract(item, `${path}[${i}]`));
      } else if (typeof o === 'object') {
        paths.push({ path, type: 'object', keys: Object.keys(o) });
        for (const [key, value] of Object.entries(o)) {
          const keyPath = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key) 
            ? `${path}.${key}` 
            : `${path}['${key.replace(/'/g, "\\'")}']`;
          extract(value, keyPath);
        }
      } else {
        paths.push({ path, type: typeof o, value: includeValues ? o : undefined });
      }
    }
    
    extract(obj);
    return { type: 'text', data: JSON.stringify(paths, null, 2) };
  }
};

function deepMerge(target, source) {
  const result = { ...target };
  
  for (const [key, value] of Object.entries(source)) {
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      if (result[key] !== null && typeof result[key] === 'object' && !Array.isArray(result[key])) {
        result[key] = deepMerge(result[key], value);
      } else {
        result[key] = value;
      }
    } else {
      result[key] = value;
    }
  }
  
  return result;
}


// Run a sub-pipeline on a value at a path
jsonTools['json-pipeline'] = async (input, params) => {
  if (!executePipelineFn) {
    throw new Error('Pipeline execution not available');
  }
  
  const obj = JSON.parse(input.data);
  const path = params.path;
  if (!path) throw new Error('Path is required');
  
  // Get the pipeline definition - either from URL or inline JSON
  let subPipeline;
  const pipelineSource = params.pipeline || '';
  
  if (pipelineSource.includes('?p=') || pipelineSource.startsWith('http')) {
    // Parse from URL
    subPipeline = parsePipelineFromUrl(pipelineSource);
  } else if (pipelineSource.trim().startsWith('{') || pipelineSource.trim().startsWith('[')) {
    // Inline JSON - could be full pipeline or just steps array
    const parsed = JSON.parse(pipelineSource);
    if (Array.isArray(parsed)) {
      subPipeline = { version: '1.0', steps: parsed };
    } else if (parsed.steps) {
      subPipeline = parsed;
    } else {
      throw new Error('Invalid pipeline format - expected {steps: [...]} or [...]');
    }
  } else {
    throw new Error('Pipeline must be a URL or JSON definition');
  }
  
  if (!subPipeline.steps || subPipeline.steps.length === 0) {
    throw new Error('Pipeline has no steps');
  }
  
  // Extract value at path
  const value = getPath(obj, path);
  
  // Prepare input for sub-pipeline - convert value to text input
  const subInput = {
    text: typeof value === 'string' ? value : JSON.stringify(value)
  };
  
  // Modify first step to use text input
  const modifiedPipeline = {
    ...subPipeline,
    steps: subPipeline.steps.map((step, i) => {
      if (i === 0) {
        return {
          ...step,
          input: { type: 'text', value: subInput.text }
        };
      }
      return step;
    })
  };
  
  // Execute sub-pipeline
  const result = await executePipelineFn(modifiedPipeline, subInput, {});
  
  // Get result value
  let resultValue;
  if (result.result.type === 'text') {
    // Try to parse as JSON, otherwise use as string
    try {
      resultValue = JSON.parse(result.result.data);
    } catch {
      resultValue = result.result.data;
    }
  } else {
    // For binary results, encode as base64
    resultValue = result.result.data.toString('base64');
  }
  
  // Set result back at path
  const finalResult = setPath(obj, path, resultValue);
  
  return { type: 'text', data: JSON.stringify(finalResult, null, 2) };
};

// Run a sub-pipeline on each item in an array at a path
jsonTools['json-pipeline-map'] = async (input, params) => {
  if (!executePipelineFn) {
    throw new Error('Pipeline execution not available');
  }
  
  const obj = JSON.parse(input.data);
  const path = params.path;
  if (!path) throw new Error('Path is required');
  
  // Get the pipeline definition
  let subPipeline;
  const pipelineSource = params.pipeline || '';
  
  if (pipelineSource.includes('?p=') || pipelineSource.startsWith('http')) {
    subPipeline = parsePipelineFromUrl(pipelineSource);
  } else if (pipelineSource.trim().startsWith('{') || pipelineSource.trim().startsWith('[')) {
    const parsed = JSON.parse(pipelineSource);
    if (Array.isArray(parsed)) {
      subPipeline = { version: '1.0', steps: parsed };
    } else if (parsed.steps) {
      subPipeline = parsed;
    } else {
      throw new Error('Invalid pipeline format');
    }
  } else {
    throw new Error('Pipeline must be a URL or JSON definition');
  }
  
  if (!subPipeline.steps || subPipeline.steps.length === 0) {
    throw new Error('Pipeline has no steps');
  }
  
  // Get array at path
  const arr = getPath(obj, path);
  if (!Array.isArray(arr)) {
    throw new Error('Value at path must be an array');
  }
  
  // Process each item
  const results = [];
  for (const item of arr) {
    const itemText = typeof item === 'string' ? item : JSON.stringify(item);
    
    const modifiedPipeline = {
      ...subPipeline,
      steps: subPipeline.steps.map((step, i) => {
        if (i === 0) {
          return { ...step, input: { type: 'text', value: itemText } };
        }
        return step;
      })
    };
    
    const result = await executePipelineFn(modifiedPipeline, { text: itemText }, {});
    
    let resultValue;
    if (result.result.type === 'text') {
      try {
        resultValue = JSON.parse(result.result.data);
      } catch {
        resultValue = result.result.data;
      }
    } else {
      resultValue = result.result.data.toString('base64');
    }
    
    results.push(resultValue);
  }
  
  // Set results back at path
  const finalResult = setPath(obj, path, results);
  
  return { type: 'text', data: JSON.stringify(finalResult, null, 2) };
};

/**
 * Parse a pipeline from a piper URL
 */
function parsePipelineFromUrl(url) {
  try {
    // Extract the 'p' parameter
    let encoded;
    if (url.includes('?')) {
      const urlObj = new URL(url);
      encoded = urlObj.searchParams.get('p');
    } else {
      // Maybe just the encoded part was passed
      encoded = url;
    }
    
    if (!encoded) {
      throw new Error('No pipeline data found in URL');
    }
    
    // Decode: base64 -> pako inflate -> JSON
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
    const binary = Buffer.from(padded, 'base64');
    const json = pako.inflate(binary, { to: 'string' });
    const data = JSON.parse(json);
    
    return data.pipeline || data;
  } catch (err) {
    throw new Error(`Failed to parse pipeline URL: ${err.message}`);
  }
}
