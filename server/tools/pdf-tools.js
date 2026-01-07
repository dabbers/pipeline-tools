// PDF processing tools
import PDFDocument from 'pdfkit';
import sharp from 'sharp';

/**
 * Create a PDF from multiple files (images and text).
 * Each file becomes a page in the PDF, in order.
 * @param {Object} input - Input containing files array
 * @param {Object} params - Parameters for PDF creation
 * @returns {Object} - PDF result
 */
async function createPdfFromFiles(input, params = {}) {
  if (!input.files || !Array.isArray(input.files) || input.files.length === 0) {
    throw new Error('At least one file is required to create a PDF');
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

export const pdfTools = {
  'create': async (input, params) => {
    // This tool expects input.files to be an array of file objects
    // Each file object should have { type: 'image'|'text', data: Buffer|string }
    if (!input.files || !Array.isArray(input.files)) {
      throw new Error('Create PDF tool requires multiple files. Provide files via the files array.');
    }
    
    return createPdfFromFiles(input, params);
  }
};

export { createPdfFromFiles };
