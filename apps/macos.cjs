// Only invoked from native menu clicks. Restrict all operations to fixed
// settings and to applications explicitly chosen through the system picker.
const { dialog, shell, app, globalShortcut, powerMonitor, screen, Menu } = require('electron');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { realpath, stat } = require('node:fs/promises');
const { join, dirname, basename } = require('node:path');
const exec = promisify(execFile);

module.exports = function macUtilities(win, action, confirm, info) {
  const clipboard = require('./clipboard.cjs')({
    globalShortcut, confirm, info, launch:()=>require('node:child_process').spawn(
      join(__dirname,'bin','pipeline-clipboard'),[],{stdio:['pipe','ignore','ignore']})
  });
  let scrolling;
  function stopScrolling() {
    const child=scrolling;
    scrolling=undefined;
    child?.stdin.end();
    const item=Menu.getApplicationMenu()?.getMenuItemById('scroll-default');
    if (item) item.checked=true;
  }
  function startScrolling(mode) {
    const previous=scrolling;
    scrolling=undefined;
    previous?.stdin.end();
    const child=require('node:child_process').spawn(join(__dirname,'bin','pipeline-scroll'),[mode],
      {stdio:['pipe','ignore','ignore']});
    scrolling=child;
    const finish=code=>{
      if (scrolling!==child) return;
      stopScrolling();
      if (!win.isDestroyed()) info('Scroll direction',code===2 ?
        'Scroll reversal needs macOS Accessibility access. The system direction is unchanged.' :
        'Scroll reversal stopped. The system direction is active.');
    };
    child.once('error',()=>finish(1));
    child.stdin.on('error',()=>finish(1));
    child.once('exit',finish);
  }
  function stopSessions() {
    clipboard.stop();
    stopScrolling();
  }
  powerMonitor.on('lock-screen',stopSessions);
  powerMonitor.on('suspend',stopSessions);
  win.once('closed',()=>{
    powerMonitor.removeListener('lock-screen',stopSessions);
    powerMonitor.removeListener('suspend',stopSessions);
    stopSessions();
  });
  async function pickApp() {
    const {filePaths} = await dialog.showOpenDialog(win,{
      defaultPath:'/Applications',properties:['openFile'],filters:[{name:'Application',extensions:['app']}]
    });
    if (!filePaths.length) return;
    const path=await realpath(filePaths[0]);
    if (!path.endsWith('.app') || !(await stat(path)).isDirectory()) throw Error('Choose an application bundle');
    const {stdout}=await exec('/usr/bin/plutil',['-extract','CFBundleIdentifier','raw','-o','-',join(path,'Contents/Info.plist')]);
    const id=stdout.trim();
    if (!/^[\w.-]+$/.test(id) || id.startsWith('-')) throw Error('Invalid application ID');
    return {path,id};
  }

  async function changePreference(domain,key,processName) {
    const {stdout}=await exec('/usr/bin/defaults',['read',domain,key]).catch(()=>({stdout:'0'}));
    const enabled=!/^(1|true|yes)$/i.test(stdout.trim());
    if (!await confirm((enabled?'Enable ':'Disable ')+key+' and restart '+processName+'?')) return;
    await exec('/usr/bin/defaults',['write',domain,key,'-bool',String(enabled)]);
    await exec('/usr/bin/killall',[processName]);
  }

  return [
    ...(process.arch==='arm64' ? [
      action('External monitor controls…',()=>require('./display.cjs').adjust({screen,dialog,win,info}))
    ]:[]),
    {label:'Vertical scrolling across apps',submenu:[
      {label:'System direction',id:'scroll-default',type:'radio',checked:true,click:stopScrolling},
      {label:'Reverse mouse wheels',type:'radio',click:()=>startScrolling('wheel')},
      {label:'Reverse continuous scrolling and trackpads',type:'radio',click:()=>startScrolling('continuous')}
    ]},
    action('Clipboard history…',clipboard.open),
    action('Stop and clear clipboard history',clipboard.stop),
    action('Show or hide hidden files in Finder',()=>changePreference('com.apple.finder','AppleShowAllFiles','Finder')),
    action('Toggle automatic Dock hiding',()=>changePreference('com.apple.dock','autohide','Dock')),
    action('Toggle Dock indicators for hidden apps',()=>changePreference('com.apple.dock','showhidden','Dock')),
    action('Reset one app permission…',async()=>{
      const target=await pickApp();
      if (!target) return;
      const services=['Camera','Microphone','ScreenCapture'];
      const {response}=await dialog.showMessageBox(win,{
        message:'Reset access for '+target.id+'? macOS will ask again next time.',
        buttons:['Cancel',...services],defaultId:0,cancelId:0
      });
      if (!response) return;
      await exec('/usr/bin/tccutil',['reset',services[response-1],target.id]);
      await info('Permission reset','Quit and reopen '+basename(target.path)+' to request access.');
    }),
    ...['Review an app cache…','Review app data before uninstalling…'].map((label,index)=>action(label,async()=>{
      const target=await pickApp();
      if (!target) return;
      const home=app.getPath('home');
      if (!['/Applications',join(home,'Applications')].includes(dirname(target.path)) ||
          app.getPath('exe').startsWith(target.path+'/')) throw Error('Choose another app in Applications.');
      const {reviewCache,reviewData}=require('./mac-cache.cjs');
      const choose=async items=>{
        const {response}=await dialog.showMessageBox(win,{
          message:basename(target.path)+' · '+target.id,
          detail:'Choose one item to review. A matching name alone does not establish ownership. The application will stay installed.',
          buttons:['Cancel',...items],cancelId:0,defaultId:0
        });
        return response-1;
      };
      const trash=path=>shell.trashItem(path);
      const result=index ? await reviewData(home,target.id,choose,confirm,trash) :
        await reviewCache(home,target.id,confirm,trash);
      if (result) await info('App data',result);
    })),
    action('Move an application to Trash…',async()=>{
      const target=await pickApp();
      if (!target) return;
      if (!['/Applications',join(app.getPath('home'),'Applications')].includes(dirname(target.path)) ||
          app.getPath('exe').startsWith(target.path+'/') || target.id.startsWith('com.apple.')) {
        throw Error('Choose a third-party app directly inside Applications.');
      }
      if (!await confirm('Move '+target.path+' to Trash? App data and preferences will be kept.')) return;
      await shell.trashItem(target.path);
    }),
    action('Eject removable volumes…',async()=>{
      if (!await confirm('Ask Finder to safely eject all ejectable local volumes, including disk images?')) return;
      await exec('/usr/bin/osascript',['-e','tell application "Finder" to eject (every disk whose ejectable is true and local volume is true)']);
    }),
    action('Open Passwords for a saved Wi-Fi network',()=>shell.openPath('/System/Applications/Passwords.app'))
  ];
};
