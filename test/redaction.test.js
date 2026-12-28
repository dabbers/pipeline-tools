import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees } from 'pdf-lib';
import { raster, extract } from '../shared/documents.js';
import { executePipeline } from '../server/pipeline.js';
import sharp from 'sharp';

async function apply(tool,buffer,params) {
  const file={buffer,mimetype:tool.startsWith('pdf/')?'application/pdf':'image/png'};
  return (await executePipeline({steps:[{tool,id:'x',input:{type:'upload'},params}]},{file})).result.data;
}

test('literal redaction erases visible glyphs even on rotated and cropped pages',async()=>{
  const doc=await PDFDocument.create();
  for (const angle of [0,90,180,270]) {
    const page=doc.addPage([300,180]);
    page.setCropBox(20,20,250,140);
    page.setRotation(degrees(angle));
    page.drawText('Secret',{x:50,y:120,size:16});
    page.drawText('SECRET',{x:100,y:85,size:16});
    page.drawText('Public',{x:50,y:40,size:16});
  }
  const input=await doc.save();
  const output=await apply('pdf/redact-text',input,{query:'secret'});
  assert.equal((await extract(output)).trim(),'');
  const originals=[];
  await raster(input,2,image=>originals.push(image));
  await raster(output,2,({width,height,data},index)=>{
    const original=originals[index-1];
    assert.equal(width,original.width);
    let preserved=0,covered=0;
    for (let y=0;y<height;y++) for(let x=0;x<width;x++) {
      const i=4*(y*width+x);
      const baseline=[height-y,x,y,width-x][index-1];
      if (baseline>100 && original.data[i]<200) {
        // Neighbourhood around each ink pixel must be completely opaque.
        for(const d of [-width,-1,0,1,width]) assert.equal(data[i+4*d],0);
        covered++;
      } else if (baseline<100 && data[i]<100) preserved++;
    }
    assert.ok(covered>50 && preserved>50);
  });
  await assert.rejects(apply('pdf/redact-text',input,{query:'absent'}),e=>e.message.includes('No matches'));
});
test('region lists fail closed and erase all selected image and PDF regions',async()=>{
  const doc=await PDFDocument.create();
  doc.addPage([100,100]); doc.addPage([100,100]);
  const data=await doc.save();
  const boxes=[1,2].map(page=>({page,left:page*10,top:5,width:6,height:8}));
  const params={regions:JSON.stringify(boxes)};
  const output=await apply('pdf/redact',data,params);
  await raster(output,1,(image,page)=>assert.equal(image.data[4*(605+page*10)],0));
  boxes[1].page=3;
  await assert.rejects(apply('pdf/redact',data,{regions:JSON.stringify(boxes)}),e=>e.message.includes('Page not found'));
  const input=await sharp({create:{width:40,height:20,channels:4,background:'white'}}).png().toBuffer();
  const pixels=await sharp(await apply('image/redact',input,params)).raw().toBuffer();
  for (const x of [10,21]) assert.deepEqual([...pixels.subarray(4*(240+x),4*(241+x))],[0,0,0,255]);
});

test('ink is visible on rotated PDF crops and keeps text selectable',async()=>{
  const doc=await PDFDocument.create();
  const strokes=[];
  for(const angle of [0,90,180,270]) {
    const page=doc.addPage([300,220]);
    page.setCropBox(20,10,230,190);
    page.setRotation(degrees(angle));
    page.drawText('Keep',{x:100,y:100,size:10});
    strokes.push({page:strokes.length+1,points:[[10,15],[45,15],[45,40]],color:'#ff0000',size:4});
  }
  const output=await apply('pdf/ink',await doc.save(),{strokes:JSON.stringify(strokes)});
  assert.equal((await extract(output)).match(/Keep/g).length,4);
  await raster(output,1,({width,data})=>{
    const i=4*(15*width+25);
    assert.deepEqual([...data.slice(i,i+3)],[255,0,0]);
  });
});
test('freehand ink draws continuous strokes and rejects invalid points',async()=>{
  const input=await sharp({create:{width:50,height:50,channels:4,background:'white'}}).png().toBuffer();
  const line={points:[[3,5],[40,5]],color:'#0000ff',size:3};
  const params=()=>({strokes:JSON.stringify([line])});
  const pixels=await sharp(await apply('image/annotate',input,params())).raw().toBuffer();
  for(let x=3;x<41;x++) assert.deepEqual([...pixels.subarray(4*(250+x),4*(251+x))],[0,0,255,255]);
  line.points.push([52,6]);
  await assert.rejects(apply('image/annotate',input,params()),e=>e.message.includes('outside image'));
});

test('turn rotated flat pages into fillable forms and preserve visual field positions',async()=>{
  const doc=await PDFDocument.create();
  for (const angle of [0,90,180,270]) {
    const page=doc.addPage([300,220]);
    page.setCropBox(20,10,230,190);
    page.setRotation(degrees(angle));
  }
  let result=await doc.save();
  for (let page=1;page<=4;page++) {
    const box={page,left:10,top:30,width:100,height:20};
    result=await apply('pdf/add-field',result,{...box,name:'name'+page});
    result=await apply('pdf/add-field',result,{...box,kind:'checkbox',name:'consent'+page,left:130,width:20});
    result=await apply('pdf/add-field',result,{...box,kind:'label',name:'title',value:'Label',top:8});
  }
  const values={};
  for (let i=1;i<=4;i++) {values['name'+i]='Alice';values['consent'+i]=true;}
  const editable=await apply('pdf/fill',result,{fields:JSON.stringify(values),output:'editable'});
  const metadata=await apply('pdf/form-fields',editable,{});
  assert.doesNotMatch(metadata,/Alice/);
  assert.equal(JSON.parse(metadata).length,8);
  assert.equal(JSON.parse(metadata)[1].kind,'checkbox');
  const form=(await PDFDocument.load(editable)).getForm();
  assert.equal(form.getTextField('name3').getText(),'Alice');
  assert.ok(form.getCheckBox('consent2').isChecked());
  const flat=await apply('pdf/fill',editable,{fields:'{}'});
  assert.equal((await PDFDocument.load(flat)).getForm().getFields().length,0);
  await raster(flat,2,({width,data},page)=>{
    function dark(x,y,w,h) {
      let count=0;
      for(let i=x*2;i<(x+w)*2;i++) for(let j=y*2;j<(y+h)*2;j++) if(data[4*(j*width+i)]<100) count++;
      return count;
    }
    assert.ok(dark(10,8,70,18)>30,'Fixed label on '+page);
    assert.ok(dark(14,33,60,14)>30,'Filled text on '+page);
    assert.ok(dark(133,33,14,14)>20,'Checkbox on '+page);
  });
});
