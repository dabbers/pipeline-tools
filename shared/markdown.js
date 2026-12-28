import { marked } from 'marked';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ink=rgb(.09,.13,.19), blue=rgb(.04,.32,.67), muted=rgb(.33,.4,.48);
const tint=rgb(.94,.96,.98), border=rgb(.8,.84,.89);

// Never resolve external resources. Images contribute only their alt text.
function inline(tokens, style={}) {
  const runs=[];
  for (const t of tokens) {
    if (t.type==='br') runs.push({newline:true});
    else if (t.type==='image') runs.push({...style,text:t.text || 'Image'});
    else if (t.tokens) runs.push(...inline(t.tokens,{...style,[t.type]:true}));
    else if (t.type!=='html' && t.type!=='checkbox') runs.push({...style,text:t.text ?? t.raw,code:t.type==='codespan'});
  }
  return runs;
}

export async function markdownPDF(source,loadFont) {
  const doc=await PDFDocument.create();
  const [regular,bold,italic,both,mono]=await Promise.all([StandardFonts.Helvetica,StandardFonts.HelveticaBold,
    StandardFonts.HelveticaOblique,StandardFonts.HelveticaBoldOblique,StandardFonts.Courier].map(name=>doc.embedFont(name)));
  const supported=new Set(regular.getCharacterSet());
  let unicode, repertoire;
  if ([...source].some(c=>!supported.has(c.codePointAt(0)) && !/\s/.test(c))) {
    doc.registerFontkit(fontkit);
    unicode=await doc.embedFont(await loadFont(),{subset:true});
    repertoire=new Set(unicode.getCharacterSet());
  }
  let page=doc.addPage([612,792]), y=750;
  function space(height) {
    if (y-height<42) { page=doc.addPage([612,792]); y=750; }
  }
  function wrap(runs,width,size) {
    const lines=[[]];
    let used=0;
    const next=()=>{ lines.push([]); used=0; };
    for (const run of runs) {
      if (run.newline) { next(); continue; }
      const face=run.code?mono:run.strong?(run.em?both:bold):run.em?italic:regular;
      const color=run.link?blue:run.del?muted:ink;
      function add(text,font,w) {
        const row=lines.at(-1), prev=row.at(-1);
        if (prev && prev.font===font && prev.color===color && prev.strike===run.del) {
          prev.text+=text; prev.width+=w;
        } else row.push({text,font,color,x:used,width:w,strike:run.del});
        used+=w;
      }
      for (let part of run.text.replaceAll('\t','    ').split(/(\s+)/)) {
        if (!part) continue;
        if (!run.code && /^\s/.test(part)) {
          if (!used) continue;
          part=' ';
        }
        const chars=[...part];
        const font=chars.every(c=>supported.has(c.codePointAt(0)))?face:unicode;
        if (!font || (font===unicode && chars.some(c=>!repertoire.has(c.codePointAt(0)))))
          throw Error('The bundled fonts cannot render a character in '+part.slice(0,24));
        const w=font.widthOfTextAtSize(part,size);
        if (used && used+w>width) next();
        if (w<=width) {
          if (used || run.code || part!==' ') add(part,font,w);
        } else for (const c of chars) {
          const cw=font.widthOfTextAtSize(c,size);
          if (used+cw>width) next();
          add(c,font,cw);
        }
      }
    }
    return lines;
  }
  function paint(line,x,size) {
    for (const chunk of line) {
      const {text,font,color,width,strike}=chunk;
      const left=x+chunk.x;
      page.drawText(text,{x:left,y:y-size,font,size,color});
      if (strike || color===blue) {
        const baseline=y-size+(strike?size*.32:-1);
        page.drawLine({start:{x:left,y:baseline},end:{x:left+width,y:baseline},thickness:.6,color});
      }
    }
  }
  function blocks(tokens,x=42,quote=false) {
    if (x>490) throw Error('Markdown nested too deeply');
    for (const t of tokens) {
      if (['space','def','checkbox'].includes(t.type)) continue;
      if (t.type==='list') {
        t.items.forEach((item,i)=>{
          const label=item.task?(item.checked?'[x]':'[ ]'):t.ordered?(t.start+i)+'.':'•';
          space(24);
          paint(wrap([{text:label}],40,11)[0],x,11);
          blocks(item.tokens,x+Math.max(22,regular.widthOfTextAtSize(label,11)+6),quote);
        });
      } else if (t.type==='blockquote') {
        blocks(t.tokens,x+16,true);
      } else if (t.type==='hr') {
        space(12);
        page.drawLine({start:{x,y:y-4},end:{x:570,y:y-4},thickness:1,color:border});
        y-=12;
      } else if (t.type==='table') {
        const col=(570-x)/t.header.length;
        if (col<24) throw Error('Too many Markdown table columns');
        for (const [i,row] of [t.header,...t.rows].entries()) {
          const cells=row.map(cell=>wrap(inline(cell.tokens,{strong:!i}),col-10,10));
          const rows=Math.max(...cells.map(cell=>cell.length));
          if (rows*18<=708) space(rows*18);
          for (let j=0;j<rows;j++) {
            space(18);
            cells.forEach((cell,k)=>{
              const left=x+k*col;
              page.drawRectangle({x:left,y:y-17,width:col,height:18,borderWidth:.5,borderColor:border,color:i?rgb(1,1,1):tint});
              paint(cell[j] || [],left+5,10);
            });
            y-=18;
          }
        }
        y-=8;
      } else {
        const code=t.type==='code', heading=t.type==='heading';
        const size=heading?Math.max(13,26-t.depth*3):code?10:11;
        const height=size*1.45;
        const runs=code?t.text.split('\n').flatMap((text,i)=>[...(i?[{newline:true}]:[]),{text,code:true}]):
          inline(t.tokens ?? [t],{strong:heading});
        if (heading) space(height+24);
        for (const line of wrap(runs,570-x-(code?16:0),size)) {
          space(height);
          if (code) page.drawRectangle({x,y:y-height+2,width:570-x,height:height+.2,color:tint});
          if (quote) page.drawRectangle({x:x-12,y:y-height,width:2,height,color:border});
          paint(line,x+(code?8:0),size);
          y-=height;
        }
        y+=heading?-10:-5;
      }
    }
  }
  blocks(marked.lexer(source));
  return doc.save();
}
