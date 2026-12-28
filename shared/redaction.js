// Boxes are measured from the visible top left. Round outwards so fractional
// coordinates cannot leave a one-pixel strip of the original behind.
export function erase(image,{left,top,width,height},w=image.width,h=image.height) {
  if (![left,top,width,height].every(Number.isFinite) || left<0 || top<0 ||
      width<=0 || height<=0 || left+width>w || top+height>h) throw Error('Rectangle outside page or image');
  const x0=Math.floor(left*image.width/w), x1=Math.ceil((left+width)*image.width/w);
  const y0=Math.floor(top*image.height/h), y1=Math.ceil((top+height)*image.height/h);
  for (let y=y0;y<y1;y++) {
    const start=4*(y*image.width+x0),end=4*(y*image.width+x1);
    image.data.fill(0,start,end);
    for (let i=start+3;i<end;i+=4) image.data[i]=255;
  }
}

export const regionsField = {name:'regions',type:'string',multiline:true,
  description:'Optional JSON array of rectangles with left, top, width and height. Include page for PDFs. Replaces single rectangle.'};

export function regions(value,fallback) {
  if (!value?.trim()) return [fallback];
  const boxes=JSON.parse(value);
  if (!Array.isArray(boxes) || !boxes.length || boxes.length>1000) throw Error('Provide 1 to 1000 rectangles');
  return boxes;
}

// PDFium exposes text search and page-to-bitmap transforms through the WASM
// bindings. Use the same page handle and pixel dimensions as the renderer,
// including for rotated pages and pages with a nonzero CropBox origin.
export function eraseMatches(page,image,{query,match}) {
  if (!query.trim() || query.includes('\0')) throw Error('Enter a nonempty search term');
  const api=page.module;
  const text=page.loadTextPage();
  const {malloc,free}=api.wasmExports;
  const buffer=malloc(40+2*(query.length+1));
  if (!buffer) throw Error('Unable to allocate search buffer');
  let search,found=0;
  function pixel(x,y) {
    if (!api._FPDF_PageToDevice(page.pageIdx,0,0,image.width,image.height,0,x,y,buffer+32,buffer+36))
      throw Error('Cannot locate text on page');
    return new Int32Array(api.HEAPU8.buffer,buffer+32,2).slice();
  }
  try {
    const term=new Uint16Array(api.HEAPU8.buffer,buffer+40,query.length+1);
    for (let i=0;i<query.length;i++) term[i]=query.charCodeAt(i);
    term[query.length]=0;
    search=api._FPDFText_FindStart(text,buffer+40,match==='case-sensitive'?1:0,0);
    if (!search) throw Error('PDF text search failed');
    while (api._FPDFText_FindNext(search)) {
      const start=api._FPDFText_GetSchResultIndex(search);
      const count=api._FPDFText_GetSchCount(search);
      const n=api._FPDFText_CountRects(text,start,count);
      if (n<=0) throw Error('Cannot locate matched text');
      for (let i=0;i<n;i++) {
        if (!api._FPDFText_GetRect(text,i,buffer,buffer+8,buffer+16,buffer+24))
          throw Error('Cannot read matched bounds');
        const [x,y,right,bottom]=new Float64Array(api.HEAPU8.buffer,buffer,4);
        const [x0,y0]=pixel(x,y), [x1,y1]=pixel(right,bottom);
        const left=Math.max(0,Math.min(x0,x1)-4),top=Math.max(0,Math.min(y0,y1)-4);
        erase(image,{left,top,width:Math.min(image.width,Math.max(x0,x1)+4)-left,
          height:Math.min(image.height,Math.max(y0,y1)+4)-top});
      }
      found++;
    }
    return found;
  } finally {
    if (search) api._FPDFText_FindClose(search);
    free(buffer);
  }
}
