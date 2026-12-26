const { app, BrowserWindow } = require('electron');
let server;
let window;

app.whenReady().then(async () => {
  process.env.PIPELINE_DATA = app.getPath('userData');
  if (process.platform === 'darwin') process.env.PATH += ':/opt/homebrew/bin:/usr/local/bin';
  ({ server } = await import('../server/index.js'));
  if (!server.listening) await require('node:events').once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  window = new BrowserWindow({ width: 1380, height: 900, webPreferences: {
    sandbox: true, contextIsolation: true, nodeIntegration: false
  } });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  const { installed } = await import("../server/tools/media.js");
  require("./system.cjs")(window, origin, installed("yt-dlp"));
  await window.loadURL(origin);
}).catch(error => {
  require('electron').dialog.showErrorBox('Pipeline Tools', error.message);
  app.quit();
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => server?.close());
