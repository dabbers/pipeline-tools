import assert from 'node:assert/strict';

// Provide deterministic synthetic screen pixels, never a camera or a real desktop.
export async function checkScreen(browser,origin) {
  const page=await browser.newPage({viewport:{width:800,height:740}});
  page.setDefaultTimeout(12000);
  try {
    await page.addInitScript(()=>{
      Object.defineProperty(navigator.mediaDevices,'getDisplayMedia',{value:async()=>{
        const canvas=document.createElement('canvas');
        canvas.width=400;canvas.height=300;
        const ctx=canvas.getContext('2d');
        function paint() {
          ctx.fillStyle='red';ctx.fillRect(0,0,400,300);
          ctx.fillStyle='blue';ctx.fillRect(80,50,240,200);
        }
        paint();
        const source=canvas.captureStream(30);
        window.testSource=source;
        const timer=setInterval(()=>{
          if (!source.active) clearInterval(timer);
          else paint();
        },33);
        return source;
      }});
    });
    await page.goto(origin);
    await page.waitForFunction(()=>typeof app!=='undefined' && app.tools.text?.length);
    await page.click('.utilities summary');
    for (const [i,label] of ['Screenshot area','Record area'].entries()) {
      await page.getByText(label,{exact:true}).click();
      const box=await page.locator('.markup-dialog canvas').boundingBox();
      await page.mouse.move(box.x+box.width*.25,box.y+box.height*.25);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width*.75,box.y+box.height*.75,{steps:5});
      await page.mouse.up();
      await page.click('.markup-dialog [value=done]');
      if (i) {
        await page.waitForFunction(()=>document.querySelector('.utilities').textContent.includes('Stop recording'));
        await page.waitForTimeout(650);
        await page.getByText('■ Stop recording',{exact:true}).click();
      }
      await page.waitForFunction(n=>app.inputFiles.size===n,i+1);
      const result=await page.evaluate(async()=>{
        const {file,objectUrl}=Array.from(app.inputFiles.values()).at(-1);
        const image=file.type.startsWith('video')?document.createElement('video'):new Image();
        image.src=objectUrl;
        if (image instanceof HTMLVideoElement) {
          image.muted=true;
          await image.play();
        } else await image.decode();
        const canvas=document.createElement('canvas');
        canvas.width=image.videoWidth||image.naturalWidth;
        canvas.height=image.videoHeight||image.naturalHeight;
        const ctx=canvas.getContext('2d');
        ctx.drawImage(image,0,0);
        const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let leaked=0;
        for(let i=0;i<pixels.length;i+=4) if (pixels[i]>60 || pixels[i+2]<180) leaked++;
        return {width:canvas.width,height:canvas.height,leaked,active:window.testSource.active};
      });
      assert.deepEqual(result,{width:200,height:150,leaked:0,active:false});
    }
    await page.getByText('Record area',{exact:true}).click();
    await page.click('.markup-dialog [value=cancel]');
    await page.waitForFunction(()=>!window.testSource.active);
    assert.equal(await page.evaluate(()=>app.inputFiles.size),2);
    console.log('Selected screenshot and recording contain only crop pixels. Cancel releases the source.');
  } finally {await page.close();}
}
