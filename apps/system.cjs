// OS actions live in the native menu. The renderer, HTTP API and MCP server
// have no bridge for running commands, reading the clipboard or changing settings.
const { app, Menu, dialog, screen, powerSaveBlocker, shell, desktopCapturer } = require('electron');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtemp, readFile, writeFile, rm, open, copyFile, constants } = require('node:fs/promises');
const { randomBytes } = require('node:crypto');
const exec = promisify(execFile);
const mac = process.platform === 'darwin';
const windows = process.platform === 'win32';

async function temporary(fn) {
  const dir = await mkdtemp(join(tmpdir(),'pipeline-'));
  try { return await fn(dir); }
  finally { await rm(dir,{recursive:true,force:true}); }
}

async function benchmark(dir) {
  const path = join(dir,'sample');
  const file = await open(path,'wx');
  const block = randomBytes(1024 * 1024);
  const start = performance.now();
  try {
    for (let i=0;i<64;i++) await file.writeFile(block);
    await file.sync();
  } finally { await file.close(); }
  const mid = performance.now();
  await readFile(path);
  const end = performance.now();
  return '64 MiB write ' + Math.round(64000/(mid-start)) + ' MiB/s\nBuffered read ' +
    Math.round(64000/(end-mid)) + ' MiB/s\nReads may come from the OS cache.';
}

async function battery() {
  if (mac) return (await exec('/usr/sbin/system_profiler',['SPPowerDataType'])).stdout;
  if (windows) return (await exec('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    'Get-CimInstance Win32_Battery | Format-List Name,BatteryStatus,EstimatedChargeRemaining,EstimatedRunTime,DesignCapacity,FullChargeCapacity'])).stdout;
  const devices = (await exec('upower',['-e'])).stdout.split('\n').filter(s=>s.includes('battery'));
  return (await Promise.all(devices.map(async d=>(await exec('upower',['-i',d])).stdout))).join('\n');
}

function panels() {
  if (mac) return {
    'Storage management':'com.apple.settings.Storage',
    'Wi-Fi settings':'com.apple.wifi-settings-extension',
    'Login and background items':'com.apple.LoginItems-Settings.extension',
    'App permissions':'com.apple.preference.security?Privacy',
    'Display controls':'com.apple.Displays-Settings.extension',
    'Mouse settings':'com.apple.Mouse-Settings.extension',
    'Desktop and Dock':'com.apple.Desktop-Settings.extension'
  };
  if (windows) return {
    'Storage management':'storagesense','Wi-Fi settings':'network-wifi','Startup apps':'startupapps',
    'App permissions':'privacy','Display controls':'display','Mouse settings':'mousetouchpad',
    'Uninstall apps':'appsfeatures','Clipboard history':'clipboard'
  };
  return {};
}

module.exports = function install(win,origin,downloader) {
  const info = (title,message) => dialog.showMessageBox(win,{title,message:message || 'No data available'});
  const action = (label,fn) => ({label,click:async () => {
    try { await fn(); } catch(error) { await info(label,error.message); }
  }});
  const confirm = async message => (await dialog.showMessageBox(win,{message,buttons:['Cancel','Continue'],cancelId:0,defaultId:0})).response===1;
  const awakeSession=require('./awake.cjs');
  const awake=awakeSession(powerSaveBlocker,()=>{
    const item=Menu.getApplicationMenu()?.getMenuItemById('sleep-default');
    if (item) item.checked=true;
  });
  const presentation=awakeSession(powerSaveBlocker);
  win.on('leave-full-screen',()=>{
    presentation.stop();
    const item=Menu.getApplicationMenu()?.getMenuItemById('presentation');
    if (item) item.checked=false;
  });
  win.once('closed',()=>{awake.stop();presentation.stop();});
  const session = win.webContents.session;
  // Electron's default permission behavior is permissive. Request explicitly.
  session.setPermissionRequestHandler(async (contents,permission,callback,details)=>{
    if (contents!==win.webContents || new URL(details.requestingUrl).origin!==origin || permission!=='media') return callback(false);
    callback(await confirm('Allow microphone or camera access for this recording?'));
  });
  session.setDisplayMediaRequestHandler(async (request,callback)=>{
    try {
      if (request.frame!==win.webContents.mainFrame || !request.userGesture) return callback({});
      const sources=await desktopCapturer.getSources({types:['screen','window']});
      const choices=sources.slice(0,12);
      const {response}=await dialog.showMessageBox(win,{message:'Choose what to capture',buttons:['Cancel',...choices.map(s=>s.name)],cancelId:0});
      callback(response ? {video:choices[response-1]} : {});
    } catch { callback({}); }
  },{useSystemPicker:true});

  async function urlFromEditor() {
    const value=await win.webContents.executeJavaScript('document.getElementById("textInput").value.trim()');
    const url=new URL(value);
    if (url.protocol!=='https:' || url.username || url.password) throw Error('Paste a public HTTPS URL into the Text input first.');
    if (!await confirm('Connect to '+url.hostname+' using the address in Text input?')) return null;
    return url;
  }

  const actions = [
    {label:'Keep awake',submenu:[
      {label:'Off',id:'sleep-default',type:'radio',checked:true,click:awake.stop},
      ...[15,30,60,120,240].map(minutes=>({label:minutes<60?minutes+' minutes':minutes/60+(minutes===60?' hour':' hours'),
        type:'radio',click:()=>awake.start(minutes*60000)})),
      {label:'Until turned off',type:'radio',click:()=>awake.start()}
    ]},
    {label:'Presentation mode',type:'checkbox',id:'presentation',click:item=>{
      if (item.checked) presentation.start(); else presentation.stop();
      win.setFullScreen(item.checked);
    }},
    action('Battery health',async()=>info('Battery health',await battery())),
    action('Explore folder storage…',async()=>{
      const {filePaths}=await dialog.showOpenDialog(win,{properties:['openDirectory']});
      if (!filePaths.length) return;
      const {response}=await dialog.showMessageBox(win,{message:'Scan this folder and its subfolders?',
        detail:'A duplicate check reads files that have the same size. Hidden files and links are skipped.',
        buttons:['Cancel','Sizes only','Check duplicates too'],cancelId:0,defaultId:1});
      if (!response) return;
      const {scanStorage}=await import('../server/storage.js');
      const report=await scanStorage(filePaths[0],{duplicates:response===2,limit:50});
      const size=bytes=>(bytes/1048576).toFixed(2)+' MiB';
      const section=items=>items.slice(0,5).map(item=>size(item.bytes)+'   '+item.name).join('\n');
      const summary=['Largest files',section(report.largest),'','Folders (. means files at root)',section(report.folders)];
      if (report.duplicates) summary.push('',report.duplicateGroups+' duplicate groups, '+size(report.repeatedBytes)+' in additional copies',
        ...report.duplicates.slice(0,3).map(group=>group.names.slice(0,3).join(' = ')));
      const answer=await dialog.showMessageBox(win,{message:report.files+' files, '+size(report.bytes)+', '+report.skipped+' skipped',
        detail:summary.join('\n'),buttons:['Done','Save report…'],cancelId:0,defaultId:0});
      if (answer.response===1) {
        const {filePath}=await dialog.showSaveDialog(win,{defaultPath:'storage.json'});
        if (filePath) await writeFile(filePath,JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
      }
    }),
    action('Disk speed test',async()=>info('Disk speed',await temporary(benchmark))),
    action('Pick cursor coordinates in 3 seconds',async()=>{
      await new Promise(resolve=>setTimeout(resolve,3000));
      const {x,y}=screen.getCursorScreenPoint();
      await info('Screen coordinates','X '+x+'   Y '+y);
    }),
    ...[['pdf','Print web page from Text input to PDF'],['png','Capture full web page from Text input to PNG']]
      .map(([format,label])=>action(label,async()=>{
        const url=await urlFromEditor();
        if (!url) return;
        const {filePath}=await dialog.showSaveDialog(win,{defaultPath:'page.'+format});
        if (filePath) {
          const data=await require('./page-capture.cjs').exportPage(url,format);
          await writeFile(filePath,data,{flag:'wx'});
        }
      })),
    action('Download video from Text input',async()=>{
      const url=await urlFromEditor();
      if (!url) return;
      if (!downloader) {
        // Chromium handles direct video links without sharing local cookies.
        const {session:electronSession}=require('electron');
        const isolated=electronSession.fromPartition('video-'+randomBytes(8).toString('hex'));
        isolated.once('will-download',(event,item)=>{
          if (!item.getMimeType().startsWith('video/')) {
            event.preventDefault();
            info('Direct video required','Use an HTTPS link to a video file or install yt-dlp for supported sites.');
          }
        });
        isolated.downloadURL(url.href);
        return;
      }
      const {filePath}=await dialog.showSaveDialog(win,{defaultPath:'video.mp4'});
      if (!filePath) return;
      await temporary(async dir=>{
        await exec('yt-dlp',['--ignore-config','--no-playlist','--no-plugin-dirs','--no-progress','--max-filesize','500M',
          '-f','b[ext=mp4]','-o','video.mp4','--',url.href],{cwd:dir,timeout:300000});
        await copyFile(join(dir,'video.mp4'),filePath,constants.COPYFILE_EXCL);
      });
    }),
    {type:'separator'},
    ...Object.entries(panels()).map(([label,id])=>action(label,()=>shell.openExternal((mac?'x-apple.systempreferences:':'ms-settings:')+id)))
  ];
  if (mac) actions.push(
    ...require("./macos.cjs")(win,action,confirm,info),
    action('Network speed test',async()=>info('Network quality',(await exec('/usr/bin/networkQuality',[],{timeout:120000})).stdout)),
    action('Applications in Finder',()=>shell.openPath('/Applications')),
    action('Inspect app signature',async()=>{
      const {filePaths}=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Application',extensions:['app']}]});
      if (!filePaths.length) return;
      const result=await exec('/usr/bin/codesign',['-dv','--verbose=2',filePaths[0]]);
      await info('App signature',result.stderr);
    }),
    action('Manage removable disks',()=>shell.openPath('/System/Applications/Utilities/Disk Utility.app'))
  );
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac?[{role:'appMenu'}]:[]),{role:'fileMenu'},{role:'editMenu'},
    {label:'Utilities',submenu:actions},{role:'viewMenu'},{role:'windowMenu'}
  ]));
};
