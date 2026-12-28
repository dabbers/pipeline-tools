// DDC is intentionally available only to native menu handlers. Address the
// selected CoreGraphics display ID, never the first monitor by default.
const options = {luminance:'Brightness',contrast:'Contrast',volume:'Volume'};
const {execFile}=require('node:child_process');
const exec=require('node:util').promisify(execFile);

async function command(...args) {
  try {
    const {stdout}=await exec('m1ddc',args,{timeout:6000,maxBuffer:65536});
    return stdout.trim();
  } catch (error) {
    if (error.code==='ENOENT') throw Error('Install m1ddc with Homebrew to use external monitor controls.');
    throw Error(error.stderr?.trim() || 'Display did not respond. Check the connection and DDC/CI setting.');
  }
}

async function controls(id,control,select,run=command) {
  if (!Number.isSafeInteger(id) || id<=0 || !Object.hasOwn(options,control)) throw Error('Invalid display control');
  const invoke=(action,...rest)=>run('display','id='+id,action,control,...rest);
  async function read(action) {
    const result=await invoke(action);
    if (!/^\d{1,5}$/.test(result) || Number(result)>65535) throw Error('Invalid display response');
    return Number(result);
  }
  const max=await read('max'), current=await read('get');
  if (!max || current>max) throw Error('Unsupported display range');
  const step=Math.max(1,Math.round(max/20));
  const values=[...new Set([current-step,current+step,Math.round(max/4),Math.round(max/2),Math.round(.75*max)])]
    .filter(n=>n>=0 && n<=max && n!==current);
  const index=await select({current,max,values});
  if (index===null) return;
  if (!Number.isInteger(index) || index<0 || index>=values.length) throw Error('Invalid choice');
  const target=values[index];
  if (await read('get')!==current || await read('max')!==max)
    throw Error('Display settings changed. Reopen the controls.');
  await invoke('set',String(target));
  await new Promise(resolve=>setTimeout(resolve,200));
  const actual=await read('get');
  if (actual!==target) throw Error('Requested '+target+' but the monitor reports '+actual+'.');
  return {actual,max};
}

async function adjust({screen,dialog,win,info},run=command) {
  const monitors=screen.getAllDisplays().filter(d=>!d.internal && d.id>0);
  if (!monitors.length) throw Error('No external display connected.');
  const choose=async(message,items)=>{
    const {response}=await dialog.showMessageBox(win,{message,buttons:['Cancel',...items],cancelId:0,defaultId:0});
    return response-1;
  };
  const label=m=>(m.label || 'Display')+' · '+m.size.width+' × '+m.size.height+' · '+m.id;
  const display=monitors[await choose('Choose an external monitor',monitors.map(label))];
  if (!display) return;
  const control=Object.keys(options)[await choose(label(display),Object.values(options))];
  if (!control) return;
  const result=await controls(display.id,control,async ({current,max,values})=>{
    const choice=await choose(label(display)+'\n'+options[control]+' is '+current+' of '+max+'. Choose a new value.',
      values.map(v=>String(v)+' ('+Math.round(100*v/max)+'%)'));
    if (choice<0) return null;
    if (!screen.getAllDisplays().some(m=>m.id===display.id && !m.internal && m.label===display.label))
      throw Error('The selected monitor was disconnected.');
    return choice;
  },run);
  if (result) await info(label(display),options[control]+' confirmed at '+result.actual+' of '+result.max+'.');
}

module.exports={controls,adjust};
