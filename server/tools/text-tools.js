// Text processing tools
import crypto from 'crypto';
import { evaluate } from 'mathjs';

export const textTools = {
  'length': async (input, params) => {
    return { type: 'text', data: String(input.data.length) };
  },

  'bytes': async (input, params) => {
    const encoding = params.encoding || 'utf-8';
    let bytes;
    if (encoding === 'utf-16') {
      bytes = Buffer.from(input.data, 'utf16le').length;
    } else if (encoding === 'ascii') {
      bytes = Buffer.from(input.data, 'ascii').length;
    } else {
      bytes = Buffer.from(input.data, 'utf-8').length;
    }
    return { type: 'text', data: String(bytes) };
  },

  'calculate': async (input, params) => {
    try {
      let result = evaluate(input.data);
      if (params.precision !== undefined) {
        result = Number(result).toFixed(params.precision);
      }
      return { type: 'text', data: String(result) };
    } catch (e) {
      throw new Error(`Math evaluation error: ${e.message}`);
    }
  },

  'base': async (input, params) => {
    const from = params.from || 10;
    const to = params.to;
    if (!to) throw new Error('Target base is required');
    const num = parseInt(input.data.trim(), from);
    if (isNaN(num)) throw new Error('Invalid number for given base');
    return { type: 'text', data: num.toString(to) };
  },

  'base64-encode': async (input, params) => {
    let data = input.data;
    if (typeof data === 'string') {
      data = Buffer.from(data, 'utf-8');
    }
    let result = data.toString('base64');
    if (params.urlSafe) {
      result = result.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }
    return { type: 'text', data: result };
  },

  'base64-decode': async (input, params) => {
    let data = input.data.trim();
    // Handle URL-safe base64
    data = data.replace(/-/g, '+').replace(/_/g, '/');
    // Add padding if needed
    while (data.length % 4) data += '=';
    const decoded = Buffer.from(data, 'base64').toString('utf-8');
    return { type: 'text', data: decoded };
  },

  'json-format': async (input, params) => {
    const indent = params.indent ?? 2;
    const sortKeys = params.sortKeys ?? false;
    let obj = JSON.parse(input.data);
    if (sortKeys) {
      obj = sortObject(obj);
    }
    return { type: 'text', data: JSON.stringify(obj, null, indent) };
  },

  'json-minify': async (input, params) => {
    const obj = JSON.parse(input.data);
    return { type: 'text', data: JSON.stringify(obj) };
  },

  'remove-slashes': async (input, params) => {
    // Unescape common escape sequences
    const result = input.data
      .replace(/\\\\/g, '\\')  // \\\\ -> \\
      .replace(/\\"/g, '"')     // \\" -> "
      .replace(/\\'/g, "'")     // \\' -> '
      .replace(/\\n/g, '\n')    // \\n -> newline
      .replace(/\\r/g, '\r')    // \\r -> carriage return
      .replace(/\\t/g, '\t');   // \\t -> tab
    return { type: 'text', data: result };
  },

  'url-encode': async (input, params) => {
    const component = params.component !== false;
    const result = component ? encodeURIComponent(input.data) : encodeURI(input.data);
    return { type: 'text', data: result };
  },

  'url-decode': async (input, params) => {
    const component = params.component !== false;
    const result = component ? decodeURIComponent(input.data) : decodeURI(input.data);
    return { type: 'text', data: result };
  },

  'uri-encode': async (input, params) => {
    let data = input.data;
    let mimeType = params.mimeType || input.mimeType || 'application/octet-stream';
    
    if (typeof data === 'string' && !Buffer.isBuffer(data)) {
      data = Buffer.from(data);
    }
    
    const base64 = data.toString('base64');
    return { type: 'text', data: `data:${mimeType};base64,${base64}` };
  },

  'pad-left': async (input, params) => {
    const length = params.length;
    const char = params.char || ' ';
    return { type: 'text', data: input.data.padStart(length, char) };
  },

  'pad-right': async (input, params) => {
    const length = params.length;
    const char = params.char || ' ';
    return { type: 'text', data: input.data.padEnd(length, char) };
  },

  'trim-left': async (input, params) => {
    const char = params.char || ' ';
    let result = input.data;
    while (result.startsWith(char)) {
      result = result.slice(char.length);
    }
    return { type: 'text', data: result };
  },

  'trim-right': async (input, params) => {
    const char = params.char || ' ';
    let result = input.data;
    while (result.endsWith(char)) {
      result = result.slice(0, -char.length);
    }
    return { type: 'text', data: result };
  },

  'reverse': async (input, params) => {
    return { type: 'text', data: [...input.data].reverse().join('') };
  },

  'uppercase': async (input, params) => {
    return { type: 'text', data: input.data.toUpperCase() };
  },

  'lowercase': async (input, params) => {
    return { type: 'text', data: input.data.toLowerCase() };
  },

  'hash': async (input, params) => {
    const algorithm = params.algorithm || 'sha256';
    const hash = crypto.createHash(algorithm);
    hash.update(input.data);
    return { type: 'text', data: hash.digest('hex') };
  },

  'split': async (input, params) => {
    const delimiter = params.delimiter ?? ',';
    const index = params.index ?? 0;
    const parts = input.data.split(delimiter);
    if (index < 0 || index >= parts.length) {
      throw new Error(`Index ${index} out of range (0-${parts.length - 1})`);
    }
    return { type: 'text', data: parts[index] };
  },

  'replace': async (input, params) => {
    const find = params.find;
    if (!find) throw new Error('Find pattern is required');
    const replace = params.replace ?? '';
    const isRegex = params.regex ?? false;
    const flags = params.flags ?? 'g';
    
    let result;
    if (isRegex) {
      try {
        const regex = new RegExp(find, flags);
        result = input.data.replace(regex, replace);
      } catch (e) {
        throw new Error(`Invalid regex pattern: ${e.message}`);
      }
    } else {
      // For literal replacement, escape special regex chars and use global flag
      const escaped = find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);
      result = input.data.replace(regex, replace);
    }
    return { type: 'text', data: result };
  }
};

function sortObject(obj) {
  if (Array.isArray(obj)) {
    return obj.map(sortObject);
  } else if (obj !== null && typeof obj === 'object') {
    return Object.keys(obj).sort().reduce((acc, key) => {
      acc[key] = sortObject(obj[key]);
      return acc;
    }, {});
  }
  return obj;
}
