import { rgb } from 'pdf-lib';

export const inkField={name:'strokes',type:'string',multiline:true,
  description:'JSON array of strokes with points [[x,y],...], color (#rrggbb) and size. PDF strokes include page.'};

// Keep preview coordinates in original pixels (images) or visible points (PDF).
export function strokes(json) {
  const lines=JSON.parse(json);
  if (!Array.isArray(lines) || !lines.length) throw Error('Draw at least one stroke');
  let total=0;
  for (const line of lines) {
    const {points,size,color}=line;
    if (!Array.isArray(points) || !points.length || (total+=points.length)>50000 ||
        !Number.isFinite(size) || size<0.5 || size>40 || typeof color!=='string' || !/^#[a-f\d]{6}$/i.test(color))
      throw Error('Invalid stroke or drawing too large');
    if (!points.every(p=>Array.isArray(p) && p.length===2 && p.every(v=>Number.isFinite(v) && v>=0)))
      throw Error('Invalid drawing coordinates');
  }
  return lines;
}

const channels=color=>color.slice(1).match(/../g).map(c=>parseInt(c,16));
export function paint(image,json) {
  let budget=64000000;
  for(const {points,size,color} of strokes(json)) {
    const rgba=[...channels(color),255];
    const radius=Math.max(0.75,size/2);
    let [a,b]=points[0];
    for(const [x,y] of points) {
      if (x>image.width || y>image.height) throw Error('Stroke outside image');
      const steps=Math.max(1,Math.ceil(Math.hypot(x-a,y-b)/Math.max(1,radius/2)));
      budget-=steps*(2*radius+2)**2;
      if (budget<0) throw Error('Drawing too complex');
      for(let i=0;i<=steps;i++) {
        const cx=a+(x-a)*i/steps,cy=b+(y-b)*i/steps;
        for(let row=Math.max(0,Math.floor(cy-radius));row<Math.min(image.height,cy+radius);row++)
          for(let col=Math.max(0,Math.floor(cx-radius));col<Math.min(image.width,cx+radius);col++)
            if ((row+.5-cy)**2+(col+.5-cx)**2<=radius**2)
              image.data.set(rgba,4*(row*image.width+col));
      }
      a=x;b=y;
    }
  }
  return image;
}

export function pagePoint(page,u,v) {
  const {x,y,width:w,height:h}=page.getCropBox();
  const angle=(page.getRotation().angle%360+360)%360;
  const [dx,dy]=({0:[u,h-v],90:[v,u],180:[w-u,v],270:[w-v,h-u]})[angle];
  if (dx<0 || dy<0 || dx>w || dy>h) throw Error('Position outside page');
  return {x:x+dx,y:y+dy};
}

export function drawSignature(doc,json) {
  for (const line of strokes(json)) {
    if (!Number.isInteger(line.page) || line.page<1 || line.page>doc.getPageCount()) throw Error('Page not found');
    const page=doc.getPage(line.page-1);
    const color=rgb(...channels(line.color).map(c=>c/255));
    const points=line.points.map(([u,v])=>pagePoint(page,u,v));
    for(const [i,end] of points.entries())
      page.drawLine({start:points[i-1]??end,end,color,thickness:line.size,lineCap:1});
  }
}
