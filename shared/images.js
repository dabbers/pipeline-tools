import { barcodeTools } from './barcodes.js';
import { inkField, paint } from './ink.js';
import { erase, regions, regionsField } from './redaction.js';
import { encode } from 'fast-png';
import jsQR from 'jsqr';
import { tool, number, choice } from './components.js';

const point = [number('x',0,0),number('y',0,0)];
const box = [...point,number('width',64,1),number('height',32,1)];
const png = image => ({ type:'image', mimeType:'image/png', data:encode({ ...image,channels:4 }) });
function bounds(image,{x,y,width=1,height=1}) {
  if (![x,y,width,height].every(Number.isInteger) || x+width>image.width || y+height>image.height) {
    throw Error('Select whole pixels within the image');
  }
}
function rectangle(image,p) {
  bounds(image,p);
  for (let y=0;y<p.height;y++) {
    for (let x=0;x<p.width;x++) {
      if (Math.min(x,y,p.width-1-x,p.height-1-y)<3) {
        image.data.set([240,42,40,255], 4*((p.y+y)*image.width+p.x+x));
      }
    }
  }
  return png(image);
}
function frame(image,{padding,radius,background}) {
  if (![padding,radius].every(Number.isInteger)) throw Error('Use whole pixels');
  const width=image.width+padding*2, height=image.height+padding*2;
  if (width*height>32000000) throw Error('Image too large');
  const data=new Uint8Array(width*height*4);
  const base={ocean:[29,90,175],plum:[96,48,140],slate:[48,57,78]}[background];
  const r=Math.min(radius,image.width/2,image.height/2);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const i=x-padding,j=y-padding,k=4*(y*width+x);
    const dx=Math.max(0,r-Math.min(i,image.width-1-i));
    const dy=Math.max(0,r-Math.min(j,image.height-1-j));
    const d=Math.hypot(dx,dy)-r;
    if (d<=0 && i>=0 && j>=0 && i<image.width && j<image.height) {
      const start=4*(j*image.width+i);
      data.set(image.data.subarray(start,start+4),k);
    } else {
      const light=45*(1-x/width)+28*y/height-30*Math.exp(-Math.max(0,d)/10);
      for (let c=0;c<3;c++) data[k+c]=Math.min(255,Math.max(0,base[c]+light));
      data[k+3]=255;
    }
  }
  return png({width,height,data});
}

export function imageTools(decode,loadWasm) {
  const op = (id,label,fn,fields=[],out='image') => tool('image/'+id,label,async (input,p) =>
    fn(await decode(input),p),fields,'image',out);
  return [
    op('redact','Replace rectangles with opaque black pixels',(image,p) => {
      for (const region of regions(p.regions,{...p,left:p.x,top:p.y})) erase(image,region);
      return png(image);
    },[...box,regionsField]),
    op('annotate','Draw on a screenshot or outline a rectangle',(image,p) => p.strokes?png(paint(image,p.strokes)):rectangle(image,p),[...box,inkField]),
    op('beautify','Frame a screenshot with rounded corners and a gradient',frame,
      [number('padding',48,1,500),number('radius',16,1,200),choice('background','ocean','plum','slate')]),
    op('color','Pick a pixel by coordinates from top left',(image,p) => {
      bounds(image,p);
      const start=4*(p.y*image.width+p.x);
      return { type:'text',data:'#'+Array.from(image.data.subarray(start,start+3),n=>n.toString(16).padStart(2,'0')).join('') };
    },point,'text'),
    ...barcodeTools(decode,loadWasm),
    op('read-qr','Read a QR code from an image',({data,width,height}) => {
      const code=jsQR(new Uint8ClampedArray(data),width,height);
      if (!code) throw Error('No QR code found');
      return { type:'text',data:code.data };
    },[],'text')
  ];
}
