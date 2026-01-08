// PDF processing tools
import PDFDocument from 'pdfkit';
import sharp from 'sharp';
import { PDFDocument as PDFLib, degrees } from 'pdf-lib';

/**
 * Create a PDF from multiple files (images and text).
 * Each file becomes a page in the PDF, in order.
 * @param {Object} input - Input containing files array
 * @param {Object} params - Parameters for PDF creation
 * @returns {Object} - PDF result
 */
async function createPdfFromFiles(input, params = {}) {
  if (!input.files || !Array.isArray(input.files) || input.files.length === 0) {
    throw new Error('Create PDF tool requires multiple files. Provide files via the files array.');
  }

  // PDF page size options
  const pageSize = params.pageSize || 'letter'; // letter, a4, legal
  const margin = params.margin ?? 50;
  const fontSize = params.fontSize ?? 12;
  const fontFamily = params.fontFamily || 'Helvetica';

  // Create PDF document
  const doc = new PDFDocument({
    size: pageSize,
    margin: margin,
    autoFirstPage: false // We'll add pages manually
  });

  // Collect PDF data into buffer
  const chunks = [];
  doc.on('data', chunk => chunks.push(chunk));

  const pdfPromise = new Promise((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  // Process each file
  for (let i = 0; i < input.files.length; i++) {
    const file = input.files[i];
    const fileType = file.type;
    const data = file.data;

    // Add a new page for each file
    doc.addPage();

    if (fileType === 'image') {
      // Handle image
      await addImagePage(doc, data, margin);
    } else if (fileType === 'text') {
      // Handle text
      addTextPage(doc, data, margin, fontSize, fontFamily);
    } else {
      // Unknown type, try to render as text
      const textData = Buffer.isBuffer(data) ? data.toString('utf-8') : String(data);
      addTextPage(doc, textData, margin, fontSize, fontFamily);
    }
  }

  // Finalize PDF
  doc.end();

  const pdfBuffer = await pdfPromise;

  return {
    type: 'pdf',
    data: pdfBuffer,
    mimeType: 'application/pdf'
  };
}

/**
 * Add an image to the current PDF page, scaled to fit.
 */
async function addImagePage(doc, imageData, margin) {
  // Get image dimensions
  const metadata = await sharp(imageData).metadata();
  
  // Calculate available space
  const pageWidth = doc.page.width - (margin * 2);
  const pageHeight = doc.page.height - (margin * 2);

  // Calculate scaling to fit image on page
  const scaleX = pageWidth / metadata.width;
  const scaleY = pageHeight / metadata.height;
  const scale = Math.min(scaleX, scaleY, 1); // Don't upscale

  const displayWidth = metadata.width * scale;
  const displayHeight = metadata.height * scale;

  // Center image on page
  const x = margin + (pageWidth - displayWidth) / 2;
  const y = margin + (pageHeight - displayHeight) / 2;

  // Convert image to PNG for pdfkit compatibility
  const pngBuffer = await sharp(imageData).png().toBuffer();

  doc.image(pngBuffer, x, y, {
    width: displayWidth,
    height: displayHeight
  });
}

/**
 * Add text content to the current PDF page.
 */
function addTextPage(doc, textData, margin, fontSize, fontFamily) {
  const text = Buffer.isBuffer(textData) ? textData.toString('utf-8') : String(textData);
  
  doc.font(fontFamily)
     .fontSize(fontSize)
     .text(text, margin, margin, {
       width: doc.page.width - (margin * 2),
       align: 'left'
     });
}

/**
 * Parse a page range specification like "1,5-8,10" into an array of page indices (0-based).
 * @param {string} rangeSpec - Page range specification (1-based page numbers)
 * @param {number} pageCount - Total number of pages in the PDF
 * @returns {number[]} - Array of 0-based page indices
 */
function parsePageRange(rangeSpec, pageCount) {
  const pages = new Set();
  const parts = rangeSpec.split(',').map(p => p.trim());

  for (const part of parts) {
    if (part.includes('-')) {
      const [startStr, endStr] = part.split('-').map(s => s.trim());
      const start = parseInt(startStr, 10);
      const end = parseInt(endStr, 10);
      
      if (isNaN(start) || isNaN(end)) {
        throw new Error(`Invalid range: ${part}`);
      }
      if (start < 1 || end < 1) {
        throw new Error(`Page numbers must be >= 1: ${part}`);
      }
      if (start > end) {
        throw new Error(`Invalid range (start > end): ${part}`);
      }
      
      for (let i = start; i <= end; i++) {
        if (i <= pageCount) {
          pages.add(i - 1); // Convert to 0-based
        }
      }
    } else {
      const pageNum = parseInt(part, 10);
      if (isNaN(pageNum)) {
        throw new Error(`Invalid page number: ${part}`);
      }
      if (pageNum < 1) {
        throw new Error(`Page numbers must be >= 1: ${part}`);
      }
      if (pageNum <= pageCount) {
        pages.add(pageNum - 1); // Convert to 0-based
      }
    }
  }

  return Array.from(pages).sort((a, b) => a - b);
}

/**
 * Rotate pages in a PDF.
 * @param {Object} input - Input containing PDF buffer
 * @param {Object} params - Parameters for rotation
 * @returns {Object} - Rotated PDF result
 */
async function rotatePdfPages(input, params = {}) {
  const pdfData = input.data;
  if (!pdfData) {
    throw new Error('Rotate PDF tool requires a PDF file as input.');
  }

  const angle = parseInt(params.degrees ?? params.angle ?? 90, 10);
  if (![90, 180, 270, -90, -180, -270].includes(angle)) {
    throw new Error('Rotation angle must be 90, 180, or 270 degrees (or negative equivalents).');
  }

  // Load the PDF
  const pdfDoc = await PDFLib.load(pdfData);
  const pageCount = pdfDoc.getPageCount();

  if (pageCount === 0) {
    throw new Error('PDF has no pages.');
  }

  // Determine which pages to rotate
  let pagesToRotate;
  if (params.pages) {
    pagesToRotate = parsePageRange(params.pages, pageCount);
  } else {
    // Default: rotate all pages
    pagesToRotate = Array.from({ length: pageCount }, (_, i) => i);
  }

  if (pagesToRotate.length === 0) {
    throw new Error('No valid pages selected for rotation.');
  }

  // Rotate the specified pages
  for (const pageIndex of pagesToRotate) {
    const page = pdfDoc.getPage(pageIndex);
    const currentRotation = page.getRotation().angle;
    page.setRotation(degrees(currentRotation + angle));
  }

  // Save the modified PDF
  const pdfBytes = await pdfDoc.save();

  return {
    type: 'pdf',
    data: Buffer.from(pdfBytes),
    mimeType: 'application/pdf'
  };
}

/**
 * Remove specified pages from a PDF.
 * @param {Object} input - Input containing PDF buffer
 * @param {Object} params - Parameters including pages to remove
 * @returns {Object} - PDF with pages removed
 */
async function removePdfPages(input, params = {}) {
  const pdfData = input.data;
  if (!pdfData) {
    throw new Error('Remove pages tool requires a PDF file as input.');
  }

  if (!params.pages) {
    throw new Error('Remove pages tool requires a "pages" parameter specifying which pages to remove (e.g., "1, 5-7, 10").');
  }

  // Load the source PDF
  const srcDoc = await PDFLib.load(pdfData);
  const pageCount = srcDoc.getPageCount();

  if (pageCount === 0) {
    throw new Error('PDF has no pages.');
  }

  // Parse pages to remove
  const pagesToRemove = new Set(parsePageRange(params.pages, pageCount));

  if (pagesToRemove.size === 0) {
    throw new Error('No valid pages specified for removal.');
  }

  if (pagesToRemove.size >= pageCount) {
    throw new Error('Cannot remove all pages from the PDF.');
  }

  // Determine which pages to keep (0-based indices)
  const pagesToKeep = [];
  for (let i = 0; i < pageCount; i++) {
    if (!pagesToRemove.has(i)) {
      pagesToKeep.push(i);
    }
  }

  // Create a new document and copy the pages we want to keep
  const newDoc = await PDFLib.create();
  const copiedPages = await newDoc.copyPages(srcDoc, pagesToKeep);
  
  for (const page of copiedPages) {
    newDoc.addPage(page);
  }

  // Save the new PDF
  const pdfBytes = await newDoc.save();

  return {
    type: 'pdf',
    data: Buffer.from(pdfBytes),
    mimeType: 'application/pdf'
  };
}

export const pdfTools = {
  'create': async (input, params) => {
    // This tool expects input.files to be an array of file objects
    // Each file object should have { type: 'image'|'text', data: Buffer|string }
    if (!input.files || !Array.isArray(input.files)) {
      throw new Error('Create PDF tool requires multiple files. Provide files via the files array.');
    }
    
    return createPdfFromFiles(input, params);
  },
  
  'rotate': async (input, params) => {
    return rotatePdfPages(input, params);
  },

  'remove-pages': async (input, params) => {
    return removePdfPages(input, params);
  }
};

export { createPdfFromFiles, rotatePdfPages, removePdfPages };
