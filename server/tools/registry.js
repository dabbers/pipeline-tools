// Tool Registry - defines all available tools

export const TOOL_REGISTRY = {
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
