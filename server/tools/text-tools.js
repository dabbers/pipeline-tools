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
  },

  'datetime-parse': async (input, params) => {
    const text = input.data.trim();
    const outputFormat = params.outputFormat || 'iso';
    const timezone = params.timezone || 'UTC';
    
    let date = parseDateTimeFlexible(text);
    if (!date || isNaN(date.getTime())) {
      throw new Error(`Unable to parse date: ${text}`);
    }
    
    return { type: 'text', data: formatDateTime(date, outputFormat, timezone) };
  },

  'epoch-to-date': async (input, params) => {
    const text = input.data.trim();
    const unit = params.unit || 'auto';
    const outputFormat = params.outputFormat || 'iso';
    const timezone = params.timezone || 'UTC';
    
    let timestamp = parseFloat(text);
    if (isNaN(timestamp)) {
      throw new Error(`Invalid epoch timestamp: ${text}`);
    }
    
    // Auto-detect: if > 10 digits, assume milliseconds
    if (unit === 'auto') {
      if (timestamp > 9999999999) {
        // Already in milliseconds
      } else {
        timestamp = timestamp * 1000;
      }
    } else if (unit === 'seconds') {
      timestamp = timestamp * 1000;
    }
    // else 'milliseconds' - use as-is
    
    const date = new Date(timestamp);
    if (isNaN(date.getTime())) {
      throw new Error(`Invalid timestamp: ${text}`);
    }
    
    return { type: 'text', data: formatDateTime(date, outputFormat, timezone) };
  },

  'date-to-epoch': async (input, params) => {
    const text = input.data.trim();
    const unit = params.unit || 'seconds';
    
    let date = parseDateTimeFlexible(text);
    if (!date || isNaN(date.getTime())) {
      throw new Error(`Unable to parse date: ${text}`);
    }
    
    let epoch = date.getTime();
    if (unit === 'seconds') {
      epoch = Math.floor(epoch / 1000);
    }
    
    return { type: 'text', data: String(epoch) };
  },

  'datetime-format': async (input, params) => {
    const text = input.data.trim();
    const outputFormat = params.outputFormat || 'iso';
    const timezone = params.timezone || 'UTC';
    
    let date = parseDateTimeFlexible(text);
    if (!date || isNaN(date.getTime())) {
      throw new Error(`Unable to parse date: ${text}`);
    }
    
    return { type: 'text', data: formatDateTime(date, outputFormat, timezone) };
  },

  'datetime-diff': async (input, params) => {
    const text = input.data.trim();
    const compareWith = params.compareWith;
    const unit = params.unit || 'seconds';
    
    if (!compareWith) throw new Error('compareWith date is required');
    
    let date1 = parseDateTimeFlexible(text);
    let date2 = parseDateTimeFlexible(compareWith);
    
    if (!date1 || isNaN(date1.getTime())) {
      throw new Error(`Unable to parse first date: ${text}`);
    }
    if (!date2 || isNaN(date2.getTime())) {
      throw new Error(`Unable to parse second date: ${compareWith}`);
    }
    
    let diff = date1.getTime() - date2.getTime();
    
    switch (unit) {
      case 'milliseconds': break;
      case 'seconds': diff = diff / 1000; break;
      case 'minutes': diff = diff / (1000 * 60); break;
      case 'hours': diff = diff / (1000 * 60 * 60); break;
      case 'days': diff = diff / (1000 * 60 * 60 * 24); break;
    }
    
    return { type: 'text', data: String(diff) };
  },

  'datetime-add': async (input, params) => {
    const text = input.data.trim();
    const amount = parseInt(params.amount || '0', 10);
    const unit = params.unit || 'days';
    const outputFormat = params.outputFormat || 'iso';
    const timezone = params.timezone || 'UTC';
    
    let date = parseDateTimeFlexible(text);
    if (!date || isNaN(date.getTime())) {
      throw new Error(`Unable to parse date: ${text}`);
    }
    
    let ms = 0;
    switch (unit) {
      case 'milliseconds': ms = amount; break;
      case 'seconds': ms = amount * 1000; break;
      case 'minutes': ms = amount * 1000 * 60; break;
      case 'hours': ms = amount * 1000 * 60 * 60; break;
      case 'days': ms = amount * 1000 * 60 * 60 * 24; break;
      case 'weeks': ms = amount * 1000 * 60 * 60 * 24 * 7; break;
    }
    
    const result = new Date(date.getTime() + ms);
    return { type: 'text', data: formatDateTime(result, outputFormat, timezone) };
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

// Helper function to parse various date/time formats
function parseDateTimeFlexible(text) {
  // Try various formats
  const trimmed = text.trim();
  
  // Check if it's a pure number (epoch)
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    let ts = parseFloat(trimmed);
    // Auto-detect seconds vs milliseconds
    if (ts > 9999999999) {
      return new Date(ts);
    } else {
      return new Date(ts * 1000);
    }
  }
  
  // Try ISO format first
  let date = new Date(trimmed);
  if (!isNaN(date.getTime())) {
    return date;
  }
  
  // Common formats to try
  const patterns = [
    // YYYY-MM-DD HH:MM:SS
    /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/,
    // YYYY/MM/DD HH:MM:SS
    /^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/,
    // MM/DD/YYYY HH:MM:SS
    /^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/,
    // DD/MM/YYYY HH:MM:SS (EU format)
    /^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/,
    // YYYY-MM-DD
    /^(\d{4})-(\d{2})-(\d{2})$/,
    // YYYY/MM/DD
    /^(\d{4})\/(\d{2})\/(\d{2})$/,
    // MM/DD/YYYY
    /^(\d{2})\/(\d{2})\/(\d{4})$/,
    // DD-MM-YYYY
    /^(\d{2})-(\d{2})-(\d{4})$/,
  ];
  
  // Try MM/DD/YYYY format
  let match = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (match) {
    const [_, month, day, year, hour = 0, minute = 0, second = 0] = match;
    return new Date(year, month - 1, day, hour, minute, second);
  }
  
  // Try YYYY-MM-DD format with optional time
  match = trimmed.match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const [_, year, month, day, hour = 0, minute = 0, second = 0] = match;
    return new Date(year, month - 1, day, hour, minute, second);
  }
  
  // Try DD-MM-YYYY or DD/MM/YYYY (EU format) - only if day > 12
  match = trimmed.match(/^(\d{1,2})[-\/](\d{1,2})[-\/](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (match) {
    const [_, first, second, year, hour = 0, minute = 0, sec = 0] = match;
    // If first number > 12, it's definitely day-first (EU format)
    if (parseInt(first) > 12) {
      return new Date(year, second - 1, first, hour, minute, sec);
    }
    // Default to month-first (US format)
    return new Date(year, first - 1, second, hour, minute, sec);
  }
  
  // Try common text formats (e.g., "Jan 5, 2024", "5 Jan 2024", "January 5, 2024")
  const months = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2,
    apr: 3, april: 3, may: 4, jun: 5, june: 5, jul: 6, july: 6,
    aug: 7, august: 7, sep: 8, september: 8, oct: 9, october: 9,
    nov: 10, november: 10, dec: 11, december: 11
  };
  
  // "Jan 5, 2024" or "January 5, 2024"
  match = trimmed.match(/^([a-zA-Z]+)\s+(\d{1,2}),?\s+(\d{4})/);
  if (match) {
    const monthNum = months[match[1].toLowerCase()];
    if (monthNum !== undefined) {
      return new Date(match[3], monthNum, match[2]);
    }
  }
  
  // "5 Jan 2024" or "5 January 2024"
  match = trimmed.match(/^(\d{1,2})\s+([a-zA-Z]+)\s+(\d{4})/);
  if (match) {
    const monthNum = months[match[2].toLowerCase()];
    if (monthNum !== undefined) {
      return new Date(match[3], monthNum, match[1]);
    }
  }
  
  return null;
}

// Helper function to format dates
function formatDateTime(date, format, timezone) {
  // For timezone handling, we'll use Intl.DateTimeFormat
  const getInTimezone = (d, tz) => {
    if (tz === 'UTC') {
      return {
        year: d.getUTCFullYear(),
        month: d.getUTCMonth() + 1,
        day: d.getUTCDate(),
        hour: d.getUTCHours(),
        minute: d.getUTCMinutes(),
        second: d.getUTCSeconds(),
        ms: d.getUTCMilliseconds(),
        weekday: d.getUTCDay()
      };
    } else if (tz === 'local') {
      return {
        year: d.getFullYear(),
        month: d.getMonth() + 1,
        day: d.getDate(),
        hour: d.getHours(),
        minute: d.getMinutes(),
        second: d.getSeconds(),
        ms: d.getMilliseconds(),
        weekday: d.getDay()
      };
    } else {
      // Use Intl for other timezones
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      });
      const parts = formatter.formatToParts(d);
      const get = (type) => parts.find(p => p.type === type)?.value || '';
      return {
        year: parseInt(get('year')),
        month: parseInt(get('month')),
        day: parseInt(get('day')),
        hour: parseInt(get('hour')),
        minute: parseInt(get('minute')),
        second: parseInt(get('second')),
        ms: d.getMilliseconds(),
        weekday: d.getDay()
      };
    }
  };
  
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const p = getInTimezone(date, timezone);
  
  switch (format) {
    case 'iso':
      if (timezone === 'UTC') {
        return date.toISOString();
      }
      return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
    
    case 'iso-date':
      return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
    
    case 'iso-time':
      return `${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
    
    case 'rfc2822':
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return `${days[p.weekday]}, ${pad(p.day)} ${monthNames[p.month - 1]} ${p.year} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)} ${timezone === 'UTC' ? '+0000' : ''}`;
    
    case 'us':
      return `${pad(p.month)}/${pad(p.day)}/${p.year}`;
    
    case 'us-time':
      return `${pad(p.month)}/${pad(p.day)}/${p.year} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
    
    case 'eu':
      return `${pad(p.day)}/${pad(p.month)}/${p.year}`;
    
    case 'eu-time':
      return `${pad(p.day)}/${pad(p.month)}/${p.year} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}`;
    
    case 'human':
      const monthNamesFull = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      return `${monthNamesFull[p.month - 1]} ${p.day}, ${p.year}`;
    
    case 'human-time':
      const monthNamesFull2 = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
      return `${monthNamesFull2[p.month - 1]} ${p.day}, ${p.year} at ${pad(p.hour)}:${pad(p.minute)}`;
    
    case 'unix':
      return String(Math.floor(date.getTime() / 1000));
    
    case 'unix-ms':
      return String(date.getTime());
    
    default:
      return date.toISOString();
  }
}
