// Image processing tools using Sharp
import sharp from 'sharp';

/**
 * Stack multiple images on top of each other, preserving transparency.
 * First image is top layer, last image is bottom layer.
 * @param {Array} images - Array of image inputs (Buffer or {data: Buffer})
 * @param {Object} params - Parameters for stacking
 * @returns {Object} - Stacked image result
 */
async function stackImages(images, params = {}) {
  if (!images || images.length === 0) {
    throw new Error('At least one image is required');
  }
  
  // Extract buffers from image inputs
  const imageBuffers = images.map(img => {
    if (Buffer.isBuffer(img)) return img;
    if (img.data && Buffer.isBuffer(img.data)) return img.data;
    throw new Error('Invalid image format');
  });
  
  if (imageBuffers.length === 1) {
    // Single image, just return it as PNG to preserve transparency
    const result = await sharp(imageBuffers[0]).png().toBuffer();
    return {
      type: 'image',
      data: result,
      mimeType: 'image/png'
    };
  }
  
  // Get metadata for all images
  const metadataList = await Promise.all(
    imageBuffers.map(buf => sharp(buf).metadata())
  );
  
  // Determine canvas size (use largest dimensions)
  let canvasWidth = 0;
  let canvasHeight = 0;
  for (const meta of metadataList) {
    canvasWidth = Math.max(canvasWidth, meta.width);
    canvasHeight = Math.max(canvasHeight, meta.height);
  }
  
  // If resize mode is specified, use first image dimensions
  if (params.resize === 'first') {
    canvasWidth = metadataList[0].width;
    canvasHeight = metadataList[0].height;
  } else if (params.resize === 'last') {
    const lastMeta = metadataList[metadataList.length - 1];
    canvasWidth = lastMeta.width;
    canvasHeight = lastMeta.height;
  }
  
  // Sharp composites in array order: first item is drawn first (becomes bottom of that operation)
  // We want: first image = top, last image = bottom
  // So we start with last image as base, then composite from second-to-last up to first
  const composites = [];
  
  // Build composites from second-to-last down to first (first will be on top)
  // composites[0] will be drawn first, composites[n-1] will be drawn last (on top)
  for (let i = imageBuffers.length - 2; i >= 0; i--) {
    const buf = imageBuffers[i];
    
    // Ensure PNG format for transparency
    const layerBuffer = await sharp(buf).png().toBuffer();
    
    composites.push({
      input: layerBuffer,
      left: 0,
      top: 0,
      blend: params.blend || 'over'
    });
  }
  
  // Start with the bottom (last) image as base
  let base = sharp(imageBuffers[imageBuffers.length - 1]);
  
  // Resize base if needed
  const baseMeta = metadataList[metadataList.length - 1];
  if (baseMeta.width !== canvasWidth || baseMeta.height !== canvasHeight) {
    base = base.resize(canvasWidth, canvasHeight, {
      fit: 'contain',
      background: { r: 0, g: 0, b: 0, alpha: 0 }
    });
  }
  
  // Composite all layers on top of base
  const result = await base
    .png()
    .composite(composites)
    .toBuffer();
  
  return {
    type: 'image',
    data: result,
    mimeType: 'image/png'
  };
}

export const imageTools = {
  'resize': async (input, params) => {
    let pipeline = sharp(input.data);
    const metadata = await sharp(input.data).metadata();
    
    let width = params.width;
    let height = params.height;
    
    // Handle scale parameter
    if (params.scale) {
      width = Math.round(metadata.width * params.scale / 100);
      height = Math.round(metadata.height * params.scale / 100);
    }
    
    const resizeOptions = {
      fit: params.maintainAspect !== false ? 'inside' : 'fill'
    };
    
    if (width) resizeOptions.width = width;
    if (height) resizeOptions.height = height;
    
    if (!width && !height) {
      throw new Error('Either width, height, or scale must be provided');
    }
    
    const result = await pipeline.resize(resizeOptions).toBuffer();
    return {
      type: 'image',
      data: result,
      mimeType: `image/${metadata.format || 'png'}`
    };
  },

  'dimensions': async (input, params) => {
    const metadata = await sharp(input.data).metadata();
    const format = params.format || 'csv';
    
    if (format === 'json') {
      return {
        type: 'text',
        data: JSON.stringify({ width: metadata.width, height: metadata.height })
      };
    }
    return {
      type: 'text',
      data: `${metadata.width},${metadata.height}`
    };
  },

  'compress': async (input, params) => {
    const quality = params.quality ?? 80;
    const format = params.format || 'jpeg';
    
    let pipeline = sharp(input.data);
    
    switch (format) {
      case 'jpeg':
        pipeline = pipeline.jpeg({ quality });
        break;
      case 'png':
        pipeline = pipeline.png({ quality });
        break;
      case 'webp':
        pipeline = pipeline.webp({ quality });
        break;
    }
    
    const result = await pipeline.toBuffer();
    return {
      type: 'image',
      data: result,
      mimeType: `image/${format}`
    };
  },

  'rotate': async (input, params) => {
    const degrees = params.degrees || 0;
    const metadata = await sharp(input.data).metadata();
    const result = await sharp(input.data).rotate(degrees).toBuffer();
    return {
      type: 'image',
      data: result,
      mimeType: `image/${metadata.format || 'png'}`
    };
  },

  'flip': async (input, params) => {
    const metadata = await sharp(input.data).metadata();
    let pipeline = sharp(input.data);
    
    if (params.direction === 'horizontal') {
      pipeline = pipeline.flop();
    } else {
      pipeline = pipeline.flip();
    }
    
    const result = await pipeline.toBuffer();
    return {
      type: 'image',
      data: result,
      mimeType: `image/${metadata.format || 'png'}`
    };
  },

  'grayscale': async (input, params) => {
    const metadata = await sharp(input.data).metadata();
    const result = await sharp(input.data).grayscale().toBuffer();
    return {
      type: 'image',
      data: result,
      mimeType: `image/${metadata.format || 'png'}`
    };
  },

  'crop': async (input, params) => {
    const { left, top, width, height } = params;
    const metadata = await sharp(input.data).metadata();
    
    const result = await sharp(input.data)
      .extract({ left, top, width, height })
      .toBuffer();
    
    return {
      type: 'image',
      data: result,
      mimeType: `image/${metadata.format || 'png'}`
    };
  },

  'stack': async (input, params) => {
    // This tool expects input.images to be an array of image objects
    // Each image object should have { data: Buffer, mimeType: string }
    if (!input.images || !Array.isArray(input.images)) {
      // If single image input, just return it
      if (input.data) {
        return {
          type: 'image',
          data: await sharp(input.data).png().toBuffer(),
          mimeType: 'image/png'
        };
      }
      throw new Error('Stack tool requires multiple images. Provide images via the images array.');
    }
    
    return stackImages(input.images, params);
  },

  'convert': async (input, params) => {
    const format = params.format;
    if (!format) {
      throw new Error('Output format is required');
    }
    
    const validFormats = ['jpeg', 'jpg', 'png', 'webp', 'gif', 'avif', 'tiff', 'heif'];
    const normalizedFormat = format.toLowerCase();
    
    if (!validFormats.includes(normalizedFormat)) {
      throw new Error(`Invalid format: ${format}. Supported formats: ${validFormats.join(', ')}`);
    }
    
    // Normalize jpg to jpeg for sharp
    const sharpFormat = normalizedFormat === 'jpg' ? 'jpeg' : normalizedFormat;
    
    let pipeline = sharp(input.data);
    
    // Apply format-specific options
    switch (sharpFormat) {
      case 'jpeg':
        pipeline = pipeline.jpeg({ quality: params.quality ?? 80 });
        break;
      case 'png':
        pipeline = pipeline.png({ compressionLevel: params.compressionLevel ?? 6 });
        break;
      case 'webp':
        pipeline = pipeline.webp({ quality: params.quality ?? 80 });
        break;
      case 'gif':
        pipeline = pipeline.gif();
        break;
      case 'avif':
        pipeline = pipeline.avif({ quality: params.quality ?? 50 });
        break;
      case 'tiff':
        pipeline = pipeline.tiff({ quality: params.quality ?? 80 });
        break;
      case 'heif':
        pipeline = pipeline.heif({ quality: params.quality ?? 50 });
        break;
    }
    
    const result = await pipeline.toBuffer();
    
    // Map format to mime type
    const mimeMap = {
      'jpeg': 'image/jpeg',
      'png': 'image/png',
      'webp': 'image/webp',
      'gif': 'image/gif',
      'avif': 'image/avif',
      'tiff': 'image/tiff',
      'heif': 'image/heif'
    };
    
    return {
      type: 'image',
      data: result,
      mimeType: mimeMap[sharpFormat]
    };
  }
};

export { stackImages };
