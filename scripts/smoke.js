import { checkScreen } from './screen-check.js';
import JSZip from 'jszip';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { raster } from '../shared/documents.js';
import archives from '../test/archives.json' with {type:'json'};
import { chromium } from 'playwright-core';
import express from 'express';
import assert from 'node:assert/strict';
import { once } from 'node:events';

process.env.PORT = '0';
const { server } = await import('../server/index.js');
const mobile = express().use(express.static('www')).listen(0, '127.0.0.1');
let browser;
try {
  if (!mobile.listening) await once(mobile,'listening');
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium' });
  for (const host of [server, mobile]) {
    const page = await browser.newPage({ viewport: { width: 390, height: 840 } });
    page.setDefaultTimeout(20000);
    page.on('pageerror', err => console.error(err));
    await page.goto('http://127.0.0.1:' + host.address().port);
    await page.waitForFunction(() => Object.keys(app.tools).length > 0);
    console.log(host === mobile ? 'offline' : 'website', await page.evaluate(() => Object.values(app.tools).flat().length));
    if (host === mobile) assert.equal(await page.evaluate(() => !!window.localTools), true);
    await page.click('.utilities summary');
    await page.getByText('Clean keyboard',{exact:true}).click();
    await page.keyboard.press('Control+k');
    assert.ok(await page.locator('#toolModal').isHidden());
    await page.getByRole('button',{name:'Black screen'}).click();
    assert.ok(await page.locator('.cleaning p').first().isHidden());
    await page.locator('.cleaning').click();
    assert.equal(await page.locator('.cleaning').count(),0);
    if (!await page.locator('.utilities').evaluate(e=>e.open)) await page.click('.utilities summary');
    await page.getByText('Pick map coordinates',{exact:true}).click();
    await page.selectOption('.map-dialog select',{label:'France'});
    await page.click('.map-dialog canvas');
    await page.click('.map-dialog [value=use]');
    await page.waitForFunction(()=>app.pipeline.steps[0]?.tool==='developer/coordinates');
    await page.click('.flow-menu summary');
    page.once('dialog',dialog=>dialog.accept());
    await page.click('#shrinkBtn');
    assert.equal(await page.innerText('#flowTitle'),'Shrink video');
    assert.equal(await page.locator('.pipeline-step').count(),2);
    if (process.env.SCREENSHOTS) await page.screenshot({path:process.env.SCREENSHOTS+'/'+(host===mobile?'offline':'web')+'.png'});
    await page.click('#editBtn');
    await page.locator('.move-up').last().click();
    assert.equal(await page.evaluate(()=>app.pipeline.steps[0].tool),'video/resize');
    await page.click('#editBtn');
    await page.click('.flow-menu summary');
    await page.click('#newPipelineBtn');
    await page.click('[data-tab=text]');
    await page.fill('#textInput','a,b\n1,2');
    await page.click('#addStepBtn');
    await page.fill('#catalogSearch','csv-json');
    await page.click('[data-id="developer/csv-json"]');
    await page.click('#executeBtn');
    await page.waitForSelector('#outputArea pre');
    assert.deepEqual(JSON.parse(await page.innerText('#outputArea pre')), [{ a:'1', b:'2' }]);
    assert.ok(!JSON.stringify(await page.evaluate(()=>app.definition())).includes('a,b'));
    if (host===mobile) {
      const pending=page.waitForEvent('download');
      await page.click('#downloadBtn');
      const download=await pending;
      assert.equal(download.suggestedFilename(),'output.txt');
      assert.equal(await download.failure(),null);
    }
    console.log('Overflow px', await page.evaluate(() => document.body.scrollWidth - innerWidth));
    await page.click('.flow-menu summary');
    await page.click('#newPipelineBtn');
    await page.click('#addStepBtn');
    await page.fill('#catalogSearch','add password');
    await page.click('[data-id="pdf/add-password"]');
    await page.fill('[data-param=password]','secret-test');
    await page.locator('[data-param=password]').blur();
    assert.equal(new URL(page.url()).search,'');
    if (host === mobile) {
      const results = await page.evaluate(async archives => {
        async function run(input, steps) {
          const form=new FormData();
          form.set('options','{}');
          form.set('pipeline',JSON.stringify({steps:steps.map(([tool,params],i)=>({
            id:'s'+i,tool,params,input:{type:i?'previous':typeof input==='string'?'text':['image/gif','files/zip-encrypted'].includes(tool)?'multi-upload':'upload'}
          }))}));
          form.set(typeof input==='string'?'text':'file',input);
          const response=await window.localTools.execute(form);
          if (!response.success) throw Error(JSON.stringify(response.errors));
          return response.result;
        }
        const pass={password:'local-test'};
        const barcode=await run('offline-label',[['developer/barcode'],['image/read-barcode']]);
        if (barcode.data!=='offline-label') throw Error('Barcode round trip failed');
        const fixture=(base64,name)=>new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],name,{type:'application/octet-stream'});
        const encrypted=await run(new File(['Example\n'],'probe.txt',{type:'text/plain'}),[['files/zip-encrypted',pass]]);
        for (const [format,data] of Object.entries({...archives,zip:encrypted.data})) {
          const result=await run(fixture(data,'test.'+format),[['files/unzip',{entry:'probe.txt',...pass}]]);
          if (atob(result.data)!=='Example\n') throw Error('Invalid '+format+' output');
        }
        const pdf=await run('**Hello** Δ',[['docs/markdown-pdf'],['pdf/add-password',pass],['pdf/remove-password',pass],['pdf/text']]);
        const canvas=document.createElement('canvas');
        canvas.width=500;canvas.height=120;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='white';ctx.fillRect(0,0,500,120);
        ctx.fillStyle='black';ctx.font='56px sans-serif';ctx.fillText('HELLO',40,80);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve));
        const image=new File([blob],'text.png',{type:'image/png'});
        const ocr=await run(image,[['image/ocr']]);
        const gif=await run(image,[['image/gif']]);
        const clip=new File([Uint8Array.from(atob(gif.data),c=>c.charCodeAt(0))],'clip.mp4',{type:'video/mp4'});
        const frames=await run(clip,[
          ['video/subtitles',{srt:'WEBVTT\n\n00:00.000 --> 00:01.000\nHello',size:48,position:'top'}],
          ['video/frames',{start:0.04,end:0.24,fps:5,image:'png'}]
        ]);
        return [pdf.data,ocr.data.trim(),gif.mimeType,gif.data.slice(0,4),frames.data];
      },archives);
      const frames=await JSZip.loadAsync(results.pop(),{base64:true});
      assert.equal(Object.keys(frames.files).length,1);
      const pixels=await sharp(await frames.file('frame-000001.png').async('nodebuffer'))
        .extract({left:210,top:0,width:80,height:28}).greyscale().raw().toBuffer();
      assert.ok(pixels.some(pixel=>pixel<180),'Caption outline should appear above the original text');
      assert.deepEqual(results,['Hello Δ','HELLO','image/gif','R0lG']);
      console.log('Offline PDF password, OCR, GIF, captions and frame export passed');
    }
    await page.click('.flow-menu summary');
    await page.click('#newPipelineBtn');
    const doc=await PDFDocument.create();
    doc.addPage([200,200]);doc.addPage([200,200]);
    await page.setInputFiles('#fileInput',{name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
    await page.click('#addStepBtn');
    await page.fill('#catalogSearch','redact');
    await page.click('[data-id="pdf/redact"]');
    await page.click('.step-title');
    await page.click('.markup-open');
    await page.click('.markup-dialog [value=next]');
    await page.waitForFunction(()=>document.querySelector('.markup-dialog span').textContent==='2 / 2');
    const box=await page.locator('.markup-dialog canvas').boundingBox();
    await page.mouse.move(box.x+box.width*.25,box.y+box.height*.25);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width*.75,box.y+box.height*.75,{steps:5});
    await page.mouse.up();
    await page.click('.markup-dialog [value=done]');
    await page.click('#executeBtn');
    await page.waitForSelector('#outputArea embed');
    const bytes=Buffer.from(await page.evaluate(()=>app.lastResult.data),'base64');
    await raster(bytes,1,({data},i)=>assert.equal(data[4*20100],i===2?0:255));
    console.log('PDF page selection and pointer redaction passed');
    await page.click('.flow-menu summary');
    await page.click('#newPipelineBtn');
    await page.setInputFiles('#fileInput',{name:'flat.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});
    await page.click('#addStepBtn');
    await page.fill('#catalogSearch','add-field');
    await page.click('[data-id="pdf/add-field"]');
    await page.click('.step-title');
    await page.click('.markup-open');
    const sheet=await page.locator('.markup-dialog canvas').boundingBox();
    await page.mouse.move(sheet.x+sheet.width*.15,sheet.y+sheet.height*.2);
    await page.mouse.down();
    await page.mouse.move(sheet.x+sheet.width*.85,sheet.y+sheet.height*.4,{steps:4});
    await page.mouse.up();
    await page.click('.markup-dialog [value=done]');
    await page.fill('[data-param="value"]','Jane');
    await page.click('#executeBtn');
    await page.waitForSelector('#outputArea embed');
    const filled=await PDFDocument.load(Buffer.from(await page.evaluate(()=>app.lastResult.data),'base64'));
    const field=filled.getForm().getTextField('Field1');
    assert.equal(field.getText(),'Jane');
    assert.ok(Math.abs(field.acroField.getWidgets()[0].getRectangle().x-30)<3);
    console.log('Flat PDF field placement and value passed');
    await page.close();
    await checkScreen(browser,'http://127.0.0.1:'+host.address().port);
  }
} finally {
  await browser?.close();
  server.close();
  mobile.close();
}
