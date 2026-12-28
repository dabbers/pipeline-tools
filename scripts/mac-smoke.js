import sharp from 'sharp';
import { _electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { mkdtemp,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import assert from 'node:assert/strict';

const executablePath = resolve(process.argv[2] || 'dist/Pipeline Tools-darwin-arm64/Pipeline Tools.app/Contents/MacOS/pipeline-tools');
const desktop = await _electron.launch({executablePath, timeout:20000});
try {
  const page = await desktop.firstWindow({timeout:20000});
  page.setDefaultTimeout(15000);
  await page.waitForFunction(()=>typeof app !== 'undefined' && app.tools.text?.length);
  await page.click('[data-tab=text]');
  await page.fill('#textInput','Mac test');
  await page.click('#addStepBtn');
  await page.fill('#catalogSearch','uppercase');
  await page.click('[data-id="text/uppercase"]');
  await page.click('#executeBtn');
  await page.waitForSelector('#outputArea pre');
  assert.equal(await page.innerText('#outputArea pre'),'MAC TEST');
  console.log('Packaged desktop editor transformed text');
  if (process.env.PIPELINE_TEST_APPLE_MODELS==='1') {
    await page.fill('#textInput','The red apple is on the table.');
    await page.click('#addStepBtn');
    await page.fill('#catalogSearch','translate');
    await page.click('[data-id="text/translate"]');
    await page.fill('[data-param="from"]','en');
    await page.fill('[data-param="to"]','es');
    await page.click('#executeBtn');
    await page.waitForFunction(()=>/manzana/i.test(document.querySelector('#outputArea pre')?.textContent));
    assert.match(await page.innerText('#outputArea pre'),/mesa/i);
    console.log('Packaged Mac editor translated text using local Apple languages');
  }
  await desktop.evaluate(({Menu})=>{
    const items=Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items ?? []);
    if (!items.some(item=>item.label.startsWith('Explore folder storage'))) throw Error('Missing storage command');
    if (process.platform==='darwin' && !Menu.getApplicationMenu().getMenuItemById('scroll-default')?.checked)
      throw Error('Scroll reversal should be off by default');
    if (process.platform==='darwin' && process.arch==='arm64' &&
        !items.some(item=>item.label.startsWith('External monitor controls'))) throw Error('Missing display controls');
    if (process.platform==='darwin' && !items.some(item=>item.label.startsWith('Clipboard history')))
      throw Error('Missing clipboard history command');
    if (process.platform==='darwin' && !items.some(item=>item.label.startsWith('Review an app cache')))
      throw Error('Missing cache command');
  });
  await desktop.evaluate(async ({app,powerSaveBlocker})=>{
    const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/apps/desktop.cjs');
    const awake=load('./awake.cjs');
    const indefinite=awake(powerSaveBlocker);
    let expired=false;
    const timed=awake(powerSaveBlocker,()=>{expired=true;});
    try {
      indefinite.start();
      timed.start(60);
      if (!timed.active || !indefinite.active) throw Error('Cannot start power blockers');
      await new Promise(resolve=>setTimeout(resolve,160));
      if (timed.active || !expired || !indefinite.active) throw Error('Unexpected power blocker expiration');
    } finally {indefinite.stop();timed.stop();}
    if (indefinite.active || timed.active) throw Error('Power blocker leaked');
  });
  console.log('Timed and indefinite keep-awake sessions release independently');
  const folder=await mkdtemp(join(tmpdir(),'pipeline-desktop-video-'));
  try {
    const source=join(folder,'source.mp4');
    const output=join(folder,'downloaded.mp4');
    execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=size=96x64:duration=0.4','-c:v','mpeg4',source]);
    const bytes=await readFile(source);
    await desktop.evaluate(async ({app,session,Menu},{data,folder,output})=>{
      const items=Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items ?? []);
      if (!items.some(item=>item.label.startsWith('Download video'))) throw Error('No video download menu');
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/apps/desktop.cjs');
      const download=load('./video-download.cjs');
      const isolated=session.fromPartition('download-fixture');
      const url=new URL('https://fixture.invalid/video');
      isolated.protocol.handle('https',request=>{
        if (request.url!==url.href) return new Response('page',{headers:{'Content-Type':'text/html'}});
        return new Response(Buffer.from(data,'base64'),{headers:{'Content-Type':'video/mp4'}});
      });
      try {
        await download(isolated,new URL('/page',url),folder,()=>{throw Error('HTML accepted');})
          .then(()=>{throw Error('HTML accepted');},error=>{if (!error.message.includes('direct HTTPS')) throw error;});
        await download(isolated,url,folder,name=>{
          if (name!=='video.mp4') throw Error('Wrong default file extension');
          return output;
        });
      } finally {isolated.protocol.unhandle('https');}
    },{data:bytes.toString('base64'),folder,output});
    assert.ok((await readFile(output)).equals(bytes));
    execFileSync('ffmpeg',['-v','error','-xerror','-i',output,'-f','null','-']);
    console.log('Direct video download rejected HTML, preserved bytes and decoded');
  } finally {await rm(folder,{recursive:true,force:true});}
  for (let attempt=0; attempt<4; attempt++) {
    const png=await desktop.evaluate(async ({app,Menu})=>{
      const load=process.getBuiltinModule('node:module').createRequire(app.getAppPath()+'/apps/desktop.cjs');
      const {fullPagePNG,exportPage,createPage}=load('./page-capture.cjs');
      const menu=Menu.getApplicationMenu().items.flatMap(item=>item.submenu?.items ?? []);
      if (!menu.some(item=>item.label.startsWith('Capture full web page'))) throw Error('Missing page capture menu');
      const view=createPage(640,400);
      try {
        const fixture=height=>'data:text/html,'+encodeURIComponent('<body style="margin:0;background:red"><div style="height:'+height+'px"></div><div style="height:100px;background:blue"></div>');
        await view.loadURL(fixture(2400));
        const result=await fullPagePNG(view.webContents);
        await view.loadURL(fixture(40000));
        await fullPagePNG(view.webContents).then(()=>{throw Error('Oversize accepted');},error=>{
          if (!error.message.includes('too large')) throw error;
        });
        if (view.webContents.debugger.isAttached()) throw Error('Debugger leaked');
        await exportPage(new URL('file:///'), 'png').then(()=>{throw Error('File URL accepted');},error=>{
          if (!error.message.includes('HTTPS')) throw error;
        });
        return result.toString('base64');
      } finally {view.destroy();}
    });
    const {info,data}=await sharp(Buffer.from(png,'base64')).removeAlpha().raw().toBuffer({resolveWithObject:true});
    assert.equal(info.height,2500);
    assert.deepEqual([...data.slice(0,3)],[255,0,0]);
    assert.deepEqual([...data.slice(-3)],[0,0,255]);
    const row=Math.floor(info.width/2)*3+info.width*3*2450;
    assert.deepEqual([...data.slice(row,row+3)],[0,0,255]);
  }
  console.log('Full-page PNG includes content below the viewport and rejects oversized pages');
} finally {
  await desktop.close();
}
