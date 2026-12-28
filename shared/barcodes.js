import { prepareZXingModule, readBarcodes, writeBarcode } from 'zxing-wasm/full';
import { tool, choice } from './components.js';

export function barcodeTools(decode,loadWasm) {
  let ready;
  async function start() {
    const wasmBinary=await loadWasm();
    if (!wasmBinary?.byteLength) throw Error('Missing local barcode engine');
    await prepareZXingModule({overrides:{wasmBinary},fireImmediately:true});
  }
  const load=()=>ready??=start().catch(error=>{ready=undefined;throw error;});
  return [
    tool('developer/barcode','Create a barcode as a PNG image',async ({data},{format})=>{
      if (!data || data.length>1000) throw Error('Provide 1–1,000 characters');
      await load();
      const {image,error}=await writeBarcode(data,{format,scale:5,addQuietZones:true});
      if (error || !image) throw Error(error || 'Could not create barcode');
      return {type:'image',mimeType:'image/png',data:new Uint8Array(await image.arrayBuffer())};
    },[choice('format','DataMatrix','Aztec','Code128','EAN13','EAN8','UPCA','PDF417')],'text','image'),
    tool('image/read-barcode','Read barcodes or QR codes in an image',async (input,p)=>{
      const {width,height,data}=await decode(input);
      if (width*height>32000000) throw Error('Barcode image exceeds 32 megapixels');
      await load();
      const results=await readBarcodes({width,height,data:new Uint8ClampedArray(data.buffer,data.byteOffset,data.byteLength)},
        {tryHarder:true,tryRotate:true,maxNumberOfSymbols:100});
      if (!results.length) throw Error('No readable barcode found');
      const symbols=results.map(({format,text})=>({format,text}));
      return {type:'text',data:p.output==='json'?JSON.stringify(symbols):symbols.map(s=>s.text).join('\n')};
    },[choice('output','text','json')],'image','text')
  ];
}
