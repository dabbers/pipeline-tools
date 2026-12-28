// Only register the shortcut for the lifetime of an explicitly started session.
// Closing stdin also closes the helper if the editor quits unexpectedly.
module.exports = function clipboardSession({globalShortcut, confirm, info, launch}) {
  const shortcut='Control+Alt+V';
  let current, registered=false, pending=false, generation=0;
  function stop() {
    generation++;
    if (registered) globalShortcut.unregister(shortcut);
    registered=false;
    const child=current;
    current=undefined;
    child?.stdin.end();
  }
  function show() {
    if (current?.stdin.writable) current.stdin.write('show\n');
  }
  async function open() {
    if (current) return show();
    if (pending) return;
    pending=true;
    const request=generation;
    try {
      if (!await confirm('Start clipboard history? New copied text and images from any app will be kept in memory while the history window is open. Unmarked secrets may be included. Close the window to stop and clear. Use Control Option V to show it.')) return;
      if (request!==generation) return;
      const child=launch();
      current=child;
      const finish=()=>{ if (child===current) stop(); };
      child.stdin.on('error',finish);
      child.once('exit',finish);
      child.once('error',()=>{
        finish();
        info('Clipboard history','Unable to start. Build the Mac helpers with npm run apple.');
      });
      registered=globalShortcut.register(shortcut,show);
      if (!registered) await info('Shortcut unavailable','Open Clipboard history from Utilities to bring it forward.');
    } finally {pending=false;}
  }
  return {open,stop};
};
