const { BrowserWindow } = require('electron');
const { randomUUID } = require('node:crypto');

// Keep untrusted pages out of the editor's session and block active content.
async function exportPage(url, format) {
  if (url.protocol!=='https:' || url.username || url.password) throw Error('Use an HTTPS address without credentials.');
  const page = new BrowserWindow({show:false,width:1280,height:800,webPreferences:{
    partition:'export-'+randomUUID(),sandbox:true,contextIsolation:true,
    nodeIntegration:false,javascript:false,webSecurity:true
  }});
  const contents = page.webContents;
  try {
    contents.session.setPermissionRequestHandler((_,__,cb)=>cb(false));
    contents.session.on('will-download',event=>event.preventDefault());
    contents.session.webRequest.onBeforeRequest(({url},cb)=>cb({cancel:!url.startsWith('https:') && !url.startsWith('data:')}));
    contents.setWindowOpenHandler(()=>({action:'deny'}));
    await page.loadURL(url.href);
    if (format==='pdf') return await contents.printToPDF({printBackground:true});
    return await fullPagePNG(contents);
  } finally { page.destroy(); }
}

async function fullPagePNG(contents) {
  const client = contents.debugger;
  client.attach('1.3');
  try {
    // Use one output pixel per CSS pixel even on Retina displays.
    await client.sendCommand('Emulation.setScrollbarsHidden',{hidden:true});
    await client.sendCommand('Emulation.setDeviceMetricsOverride',{
      width:0,height:0,deviceScaleFactor:1,mobile:false
    });
    const {cssContentSize} = await client.sendCommand('Page.getLayoutMetrics');
    const width = Math.ceil(cssContentSize.width), height = Math.ceil(cssContentSize.height);
    if (!(width>0 && height>0) || width>16384 || height>32000 || width*height>32000000)
      throw Error('Page too large for PNG. Try printing to PDF.');
    const {data} = await client.sendCommand('Page.captureScreenshot',{
      format:'png',captureBeyondViewport:true,fromSurface:true,
      clip:{x:0,y:0,width,height,scale:1}
    });
    return Buffer.from(data,'base64');
  } finally { if (client.isAttached()) client.detach(); }
}

module.exports = {exportPage,fullPagePNG};
