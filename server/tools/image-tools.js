// Image processing tools using Sharp
import sharp from 'sharp';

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
  }
};
