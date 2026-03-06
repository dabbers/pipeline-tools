// Tool Registry - defines all available tools

export const TOOL_REGISTRY = {
  json: [
    {
      name: 'json-get',
      category: 'json',
      description: 'Extract value at a specific JSON path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, default: '$', description: 'JSON path (e.g., "data.users[0].name" or "$[\'key\']" )' }
      ]
    },
    {
      name: 'json-set',
      category: 'json',
      description: 'Set a value at a specific JSON path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'JSON path to set' },
        { name: 'value', type: 'string', required: true, description: 'Value to set' },
        { name: 'valueType', type: 'select', required: false, default: 'string', options: ['string', 'number', 'boolean', 'null', 'json'], description: 'Type of the value' }
      ]
    },
    {
      name: 'json-delete',
      category: 'json',
      description: 'Delete a value at a specific JSON path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'JSON path to delete' }
      ]
    },
    {
      name: 'json-parse-at',
      category: 'json',
      description: 'Parse a JSON string value at a path into actual JSON',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'Path to the string to parse (e.g., "a" for {"a": "[1,2,3]"})' }
      ]
    },
    {
      name: 'json-stringify-at',
      category: 'json',
      description: 'Convert a JSON value at a path into a JSON string',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'Path to the value to stringify' }
      ]
    },
    {
      name: 'json-transform',
      category: 'json',
      description: 'Apply a transformation to a value at a path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'JSON path to transform' },
        { name: 'operation', type: 'select', required: true, options: [
          'toString', 'toNumber', 'toBoolean', 'toArray',
          'parseJSON', 'stringifyJSON',
          'keys', 'values', 'entries', 'length',
          'flatten', 'unique', 'sort', 'reverse', 'first', 'last', 'sum',
          'join', 'split', 'trim', 'uppercase', 'lowercase'
        ], description: 'Transformation operation' },
        { name: 'delimiter', type: 'string', required: false, description: 'Delimiter for join/split operations' },
        { name: 'depth', type: 'number', required: false, description: 'Depth for flatten operation' }
      ]
    },
    {
      name: 'json-map',
      category: 'json',
      description: 'Map over array items, optionally extracting a nested path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'Path to the array' },
        { name: 'extractPath', type: 'string', required: false, description: 'Path within each item to extract' }
      ]
    },
    {
      name: 'json-filter',
      category: 'json',
      description: 'Filter array items based on a condition',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'Path to the array' },
        { name: 'filterPath', type: 'string', required: false, description: 'Path within each item to check' },
        { name: 'operator', type: 'select', required: true, options: [
          'exists', 'notExists', 'equals', 'notEquals',
          'contains', 'startsWith', 'endsWith',
          'gt', 'gte', 'lt', 'lte', 'matches', 'isType'
        ], description: 'Comparison operator' },
        { name: 'compareValue', type: 'string', required: false, description: 'Value to compare against' }
      ]
    },
    {
      name: 'json-merge',
      category: 'json',
      description: 'Merge another JSON object into the input',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'mergeWith', type: 'string', required: true, description: 'JSON to merge' },
        { name: 'deep', type: 'boolean', required: false, default: true, description: 'Deep merge nested objects' }
      ]
    },
    {
      name: 'json-rename',
      category: 'json',
      description: 'Rename a key at a specific path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'oldPath', type: 'string', required: true, description: 'Current path of the key' },
        { name: 'newKey', type: 'string', required: true, description: 'New key name' }
      ]
    },
    {
      name: 'json-pick',
      category: 'json',
      description: 'Keep only specified keys from object',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'keys', type: 'string', required: true, description: 'Comma-separated keys to keep' }
      ]
    },
    {
      name: 'json-omit',
      category: 'json',
      description: 'Remove specified keys from object',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'keys', type: 'string', required: true, description: 'Comma-separated keys to remove' }
      ]
    },
    {
      name: 'json-group-by',
      category: 'json',
      description: 'Group array items by a key value',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: false, default: '$', description: 'Path to the array' },
        { name: 'groupBy', type: 'string', required: true, description: 'Path within items to group by' }
      ]
    },
    {
      name: 'json-wrap',
      category: 'json',
      description: 'Wrap a value in an object or array',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: false, default: '$', description: 'Path to wrap' },
        { name: 'wrapType', type: 'select', required: true, options: ['object', 'array'], description: 'Type of wrapper' },
        { name: 'key', type: 'string', required: false, default: 'value', description: 'Key name for object wrapper' }
      ]
    },
    {
      name: 'json-unwrap',
      category: 'json',
      description: 'Unwrap a value from object or array',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: false, default: '$', description: 'Path to unwrap' },
        { name: 'key', type: 'string', required: false, description: 'Key to extract from object' },
        { name: 'index', type: 'number', required: false, description: 'Index to extract from array' }
      ]
    },
    {
      name: 'json-flatten-keys',
      category: 'json',
      description: 'Flatten nested object to dot-notation keys',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'delimiter', type: 'string', required: false, default: '.', description: 'Key delimiter' },
        { name: 'maxDepth', type: 'number', required: false, description: 'Maximum nesting depth' }
      ]
    },
    {
      name: 'json-unflatten-keys',
      category: 'json',
      description: 'Unflatten dot-notation keys to nested object',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'delimiter', type: 'string', required: false, default: '.', description: 'Key delimiter' }
      ]
    },
    {
      name: 'json-paths',
      category: 'json',
      description: 'List all paths in a JSON structure',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'includeValues', type: 'boolean', required: false, default: true, description: 'Include values in output' }
      ]
    },
    {
      name: 'json-pipeline',
      category: 'json',
      description: 'Run a sub-pipeline on a value at a path. Paste a pipeline URL or JSON definition.',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'JSON path to the value to transform' },
        { name: 'pipeline', type: 'string', required: true, description: 'Pipeline URL (from Share) or JSON steps array' }
      ]
    },
    {
      name: 'json-pipeline-map',
      category: 'json',
      description: 'Run a sub-pipeline on each item in an array at a path',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'path', type: 'string', required: true, description: 'JSON path to the array' },
        { name: 'pipeline', type: 'string', required: true, description: 'Pipeline URL (from Share) or JSON steps array' }
      ]
    }
  ],
  video: [
    {
      name: 'truncate-start',
      category: 'video',
      description: 'Remove the first N seconds from a video',
      inputTypes: ['video'],
      outputType: 'video',
      params: [
        { name: 'seconds', type: 'number', required: true, min: 0, description: 'Seconds to remove from start' }
      ]
    },
    {
      name: 'truncate-end',
      category: 'video',
      description: 'Remove the last N seconds from a video',
      inputTypes: ['video'],
      outputType: 'video',
      params: [
        { name: 'seconds', type: 'number', required: true, min: 0, description: 'Seconds to remove from end' }
      ]
    },
    {
      name: 'compress',
      category: 'video',
      description: 'Compress video to reduce file size',
      inputTypes: ['video'],
      outputType: 'video',
      params: [
        { name: 'quality', type: 'select', required: false, default: 'medium', options: ['low', 'medium', 'high'], description: 'Compression quality' }
      ]
    },
    {
      name: 'resize',
      category: 'video',
      description: 'Resize video dimensions',
      inputTypes: ['video'],
      outputType: 'video',
      params: [
        { name: 'width', type: 'number', required: false, min: 1, description: 'Target width' },
        { name: 'height', type: 'number', required: false, min: 1, description: 'Target height' },
        { name: 'preset', type: 'select', required: false, options: ['480p', '720p', '1080p'], description: 'Resolution preset' },
        { name: 'maintainAspect', type: 'boolean', required: false, default: true, description: 'Maintain aspect ratio' }
      ]
    },
    {
      name: 'extract-audio',
      category: 'video',
      description: 'Extract audio track from video',
      inputTypes: ['video'],
      outputType: 'audio',
      params: [
        { name: 'format', type: 'select', required: false, default: 'mp3', options: ['mp3', 'wav', 'aac'], description: 'Output audio format' }
      ]
    },
    {
      name: 'extract-video',
      category: 'video',
      description: 'Remove audio track, keep only video',
      inputTypes: ['video'],
      outputType: 'video',
      params: []
    },
    {
      name: 'get-length',
      category: 'video',
      description: 'Get video duration',
      inputTypes: ['video'],
      outputType: 'text',
      params: [
        { name: 'format', type: 'select', required: false, default: 'seconds', options: ['seconds', 'milliseconds', 'formatted'], description: 'Output format' }
      ]
    },
    {
      name: 'get-resolution',
      category: 'video',
      description: 'Get video resolution',
      inputTypes: ['video'],
      outputType: 'text',
      params: [
        { name: 'format', type: 'select', required: false, default: 'csv', options: ['csv', 'json'], description: 'Output format' }
      ]
    },
    {
      name: 'grab-frame',
      category: 'video',
      description: 'Extract a single frame from video at specified timestamp',
      inputTypes: ['video'],
      outputType: 'image',
      params: [
        { name: 'ms', type: 'number', required: true, min: 0, description: 'Timestamp in milliseconds' }
      ]
    }
  ],
  image: [
    {
      name: 'resize',
      category: 'image',
      description: 'Resize image dimensions',
      inputTypes: ['image'],
      outputType: 'image',
      params: [
        { name: 'width', type: 'number', required: false, min: 1, description: 'Target width' },
        { name: 'height', type: 'number', required: false, min: 1, description: 'Target height' },
        { name: 'scale', type: 'number', required: false, min: 1, max: 200, description: 'Scale percentage' },
        { name: 'maintainAspect', type: 'boolean', required: false, default: true, description: 'Maintain aspect ratio' }
      ]
    },
    {
      name: 'dimensions',
      category: 'image',
      description: 'Get image dimensions as text',
      inputTypes: ['image'],
      outputType: 'text',
      params: [
        { name: 'format', type: 'select', required: false, default: 'csv', options: ['csv', 'json'], description: 'Output format' }
      ]
    },
    {
      name: 'compress',
      category: 'image',
      description: 'Compress image to reduce file size',
      inputTypes: ['image'],
      outputType: 'image',
      params: [
        { name: 'quality', type: 'number', required: false, default: 80, min: 1, max: 100, description: 'Compression quality (1-100)' },
        { name: 'format', type: 'select', required: false, options: ['jpeg', 'png', 'webp'], description: 'Output format' }
      ]
    },
    {
      name: 'rotate',
      category: 'image',
      description: 'Rotate image by degrees',
      inputTypes: ['image'],
      outputType: 'image',
      params: [
        { name: 'degrees', type: 'number', required: true, description: 'Rotation degrees (90, 180, 270, or any angle)' }
      ]
    },
    {
      name: 'flip',
      category: 'image',
      description: 'Flip image horizontally or vertically',
      inputTypes: ['image'],
      outputType: 'image',
      params: [
        { name: 'direction', type: 'select', required: true, options: ['horizontal', 'vertical'], description: 'Flip direction' }
      ]
    },
    {
      name: 'grayscale',
      category: 'image',
      description: 'Convert image to grayscale',
      inputTypes: ['image'],
      outputType: 'image',
      params: []
    },
    {
      name: 'crop',
      category: 'image',
      description: 'Crop image to specified region',
      inputTypes: ['image'],
      outputType: 'image',
      params: [
        { name: 'left', type: 'number', required: true, min: 0, description: 'Left offset' },
        { name: 'top', type: 'number', required: true, min: 0, description: 'Top offset' },
        { name: 'width', type: 'number', required: true, min: 1, description: 'Crop width' },
        { name: 'height', type: 'number', required: true, min: 1, description: 'Crop height' }
      ]
    },
    {
      name: 'stack',
      category: 'image',
      description: 'Stack all uploaded images on top of each other, preserving transparency. First image is top layer, last is bottom.',
      inputTypes: ['image'],
      outputType: 'image',
      multiInput: true,
      params: [
        { name: 'resize', type: 'select', required: false, options: ['largest', 'first', 'last'], default: 'largest', description: 'How to determine output size' },
        { name: 'blend', type: 'select', required: false, options: ['over', 'add', 'multiply', 'screen'], default: 'over', description: 'Blend mode for layers' }
      ]
    },
    {
      name: 'convert',
      category: 'image',
      description: 'Convert image to a different format. Input format is auto-detected.',
      inputTypes: ['image'],
      outputType: 'image',
      params: [
        { name: 'format', type: 'select', required: true, options: ['jpeg', 'jpg', 'png', 'webp', 'gif', 'avif', 'tiff', 'heif'], description: 'Output format' },
        { name: 'quality', type: 'number', required: false, default: 80, min: 1, max: 100, description: 'Quality for lossy formats (jpeg, webp, avif, tiff, heif)' },
        { name: 'compressionLevel', type: 'number', required: false, default: 6, min: 0, max: 9, description: 'Compression level for PNG (0-9)' }
      ]
    }
  ],
  pdf: [
    {
      name: 'create',
      category: 'pdf',
      description: 'Create a PDF from multiple files (images and text). Each file becomes a page.',
      inputTypes: ['image', 'text'],
      outputType: 'pdf',
      multiInput: true,
      params: [
        { name: 'pageSize', type: 'select', required: false, default: 'letter', options: ['letter', 'a4', 'legal'], description: 'PDF page size' },
        { name: 'margin', type: 'number', required: false, default: 50, min: 0, max: 200, description: 'Page margin in points' },
        { name: 'fontSize', type: 'number', required: false, default: 12, min: 6, max: 72, description: 'Font size for text pages' },
        { name: 'fontFamily', type: 'select', required: false, default: 'Helvetica', options: ['Helvetica', 'Times-Roman', 'Courier'], description: 'Font family for text pages' }
      ]
    },
    {
      name: 'rotate',
      category: 'pdf',
      description: 'Rotate pages in a PDF. Specify page range like "1,5-8,10" or leave blank to rotate all pages.',
      inputTypes: ['pdf'],
      outputType: 'pdf',
      params: [
        { name: 'degrees', type: 'select', required: true, default: '90', options: ['90', '180', '270'], description: 'Rotation angle (clockwise)' },
        { name: 'pages', type: 'string', required: false, description: 'Page range (e.g., "1,5-8,10"). Leave empty for all pages.' }
      ]
    },
    {
      name: 'remove-pages',
      category: 'pdf',
      description: 'Remove specified pages from a PDF. Pages are 1-indexed.',
      inputTypes: ['pdf'],
      outputType: 'pdf',
      params: [
        { name: 'pages', type: 'string', required: true, description: 'Pages to remove (e.g., "1, 5-7, 10")' }
      ]
    }
  ],
  text: [
    {
      name: 'length',
      category: 'text',
      description: 'Get character count of text',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'bytes',
      category: 'text',
      description: 'Get byte count of text',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'encoding', type: 'select', required: false, default: 'utf-8', options: ['utf-8', 'utf-16', 'ascii'], description: 'Text encoding' }
      ]
    },
    {
      name: 'calculate',
      category: 'text',
      description: 'Evaluate mathematical expression',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'precision', type: 'number', required: false, description: 'Decimal places' }
      ]
    },
    {
      name: 'base',
      category: 'text',
      description: 'Convert number between bases',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'from', type: 'number', required: false, default: 10, min: 2, max: 36, description: 'Source base' },
        { name: 'to', type: 'number', required: true, min: 2, max: 36, description: 'Target base' }
      ]
    },
    {
      name: 'base64-encode',
      category: 'text',
      description: 'Encode text to Base64',
      inputTypes: ['text', 'binary'],
      outputType: 'text',
      params: [
        { name: 'urlSafe', type: 'boolean', required: false, default: false, description: 'Use URL-safe encoding' }
      ]
    },
    {
      name: 'base64-decode',
      category: 'text',
      description: 'Decode Base64 to text',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'json-format',
      category: 'text',
      description: 'Pretty-print JSON',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'indent', type: 'number', required: false, default: 2, description: 'Indent spaces' },
        { name: 'sortKeys', type: 'boolean', required: false, default: false, description: 'Sort object keys' }
      ]
    },
    {
      name: 'json-minify',
      category: 'text',
      description: 'Minify JSON (remove whitespace)',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'remove-slashes',
      category: 'text',
      description: 'Remove one level of escape characters',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'url-encode',
      category: 'text',
      description: 'URL-encode a string',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'component', type: 'boolean', required: false, default: true, description: 'Use encodeURIComponent' }
      ]
    },
    {
      name: 'url-decode',
      category: 'text',
      description: 'URL-decode a string',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'component', type: 'boolean', required: false, default: true, description: 'Use decodeURIComponent' }
      ]
    },
    {
      name: 'uri-encode',
      category: 'text',
      description: 'Convert binary data to data URI',
      inputTypes: ['binary', 'image', 'video', 'audio'],
      outputType: 'text',
      params: [
        { name: 'mimeType', type: 'string', required: false, description: 'MIME type (auto-detected if not provided)' }
      ]
    },
    {
      name: 'pad-left',
      category: 'text',
      description: 'Pad string on the left',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'length', type: 'number', required: true, min: 1, description: 'Target length' },
        { name: 'char', type: 'string', required: false, default: ' ', description: 'Padding character' }
      ]
    },
    {
      name: 'pad-right',
      category: 'text',
      description: 'Pad string on the right',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'length', type: 'number', required: true, min: 1, description: 'Target length' },
        { name: 'char', type: 'string', required: false, default: ' ', description: 'Padding character' }
      ]
    },
    {
      name: 'trim-left',
      category: 'text',
      description: 'Remove characters from start',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'char', type: 'string', required: false, default: ' ', description: 'Character to remove' }
      ]
    },
    {
      name: 'trim-right',
      category: 'text',
      description: 'Remove characters from end',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'char', type: 'string', required: false, default: ' ', description: 'Character to remove' }
      ]
    },
    {
      name: 'reverse',
      category: 'text',
      description: 'Reverse a string',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'uppercase',
      category: 'text',
      description: 'Convert to uppercase',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'lowercase',
      category: 'text',
      description: 'Convert to lowercase',
      inputTypes: ['text'],
      outputType: 'text',
      params: []
    },
    {
      name: 'hash',
      category: 'text',
      description: 'Generate hash of text',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'algorithm', type: 'select', required: false, default: 'sha256', options: ['md5', 'sha1', 'sha256', 'sha512'], description: 'Hash algorithm' }
      ]
    },
    {
      name: 'split',
      category: 'text',
      description: 'Split text by delimiter and return the part at specified index',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'delimiter', type: 'string', required: false, default: ',', description: 'Delimiter to split by' },
        { name: 'index', type: 'number', required: false, default: 0, min: 0, description: 'Index of the part to return (0-based)' }
      ]
    },
    {
      name: 'replace',
      category: 'text',
      description: 'Find and replace text, with optional regex support',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'find', type: 'string', required: true, description: 'Text or pattern to find' },
        { name: 'replace', type: 'string', required: false, default: '', description: 'Replacement text (supports $1, $2 for regex groups)' },
        { name: 'regex', type: 'boolean', required: false, default: false, description: 'Treat find as regex pattern' },
        { name: 'flags', type: 'string', required: false, default: 'g', description: 'Regex flags (g=global, i=case-insensitive, m=multiline)' }
      ]
    },
    {
      name: 'datetime-parse',
      category: 'text',
      description: 'Parse a date/time string in various formats',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'outputFormat', type: 'select', required: false, default: 'iso', options: ['iso', 'iso-date', 'iso-time', 'rfc2822', 'us', 'us-time', 'eu', 'eu-time', 'human', 'human-time', 'unix', 'unix-ms'], description: 'Output format' },
        { name: 'timezone', type: 'string', required: false, default: 'UTC', description: 'Timezone (UTC, local, or IANA timezone like America/New_York)' }
      ]
    },
    {
      name: 'epoch-to-date',
      category: 'text',
      description: 'Convert Unix epoch timestamp to date string',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'unit', type: 'select', required: false, default: 'auto', options: ['auto', 'seconds', 'milliseconds'], description: 'Epoch unit (auto-detects by default)' },
        { name: 'outputFormat', type: 'select', required: false, default: 'iso', options: ['iso', 'iso-date', 'iso-time', 'rfc2822', 'us', 'us-time', 'eu', 'eu-time', 'human', 'human-time', 'unix', 'unix-ms'], description: 'Output format' },
        { name: 'timezone', type: 'string', required: false, default: 'UTC', description: 'Timezone (UTC, local, or IANA timezone)' }
      ]
    },
    {
      name: 'date-to-epoch',
      category: 'text',
      description: 'Convert date string to Unix epoch timestamp',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'unit', type: 'select', required: false, default: 'seconds', options: ['seconds', 'milliseconds'], description: 'Output unit' }
      ]
    },
    {
      name: 'datetime-format',
      category: 'text',
      description: 'Parse and reformat a date/time string',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'outputFormat', type: 'select', required: false, default: 'iso', options: ['iso', 'iso-date', 'iso-time', 'rfc2822', 'us', 'us-time', 'eu', 'eu-time', 'human', 'human-time', 'unix', 'unix-ms'], description: 'Output format' },
        { name: 'timezone', type: 'string', required: false, default: 'UTC', description: 'Timezone (UTC, local, or IANA timezone)' }
      ]
    },
    {
      name: 'datetime-diff',
      category: 'text',
      description: 'Calculate difference between two dates',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'compareWith', type: 'string', required: true, description: 'Date to compare with' },
        { name: 'unit', type: 'select', required: false, default: 'seconds', options: ['milliseconds', 'seconds', 'minutes', 'hours', 'days'], description: 'Result unit' }
      ]
    },
    {
      name: 'datetime-add',
      category: 'text',
      description: 'Add or subtract time from a date',
      inputTypes: ['text'],
      outputType: 'text',
      params: [
        { name: 'amount', type: 'number', required: true, description: 'Amount to add (negative to subtract)' },
        { name: 'unit', type: 'select', required: false, default: 'days', options: ['milliseconds', 'seconds', 'minutes', 'hours', 'days', 'weeks'], description: 'Unit of time' },
        { name: 'outputFormat', type: 'select', required: false, default: 'iso', options: ['iso', 'iso-date', 'iso-time', 'rfc2822', 'us', 'us-time', 'eu', 'eu-time', 'human', 'human-time', 'unix', 'unix-ms'], description: 'Output format' },
        { name: 'timezone', type: 'string', required: false, default: 'UTC', description: 'Timezone (UTC, local, or IANA timezone)' }
      ]
    }
  ]
};

export function getToolDefinition(category, name) {
  const tools = TOOL_REGISTRY[category];
  if (!tools) return null;
  return tools.find(t => t.name === name) || null;
}

export function getAllTools() {
  return TOOL_REGISTRY;
}
