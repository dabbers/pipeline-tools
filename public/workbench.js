function actionIcon(category,name) {
  const paths={
    compress:'M3 3l7 7M4 10h6V4m11 17-7-7m6 0h-6v6',
    resize:'M3 4h18v16H3zM3 9h18M8 9v11M16 9v11',
    image:'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 8h.1',
    video:'M3 6h13v12H3zM16 10l5-3v10l-5-3',
    text:'M4 8V5h16v3M12 5v14M9 19h6',
    audio:'M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2',
    pdf:'M5 3h10l4 4v14H5zM9 12h6M9 16h6'
  };
  const path=Object.hasOwn(paths,name)?paths[name]:Object.hasOwn(paths,category)?paths[category]:'M7 6l-5 6 5 6M17 6l5 6-5 6M14 4l-4 16';
  return '<svg viewBox="0 0 24 24"><path d="'+path+'"/></svg>';
}

// Browser capabilities are activated by gestures. No server or agent can
// start capture, read the clipboard, or silently upload a recording.
function installWorkbench(app) {
  const byId=id=>document.getElementById(id);
  const menu=document.querySelector('.flow-menu');
  document.addEventListener('click',e=>{
    if (!menu.contains(e.target) || e.target.closest('nav button')) menu.open=false;
  });
  byId('editBtn').onclick=event=>{
    const editing=document.body.classList.toggle('editing');
    event.currentTarget.textContent=editing?'Done':'Edit';
    event.currentTarget.setAttribute('aria-pressed',String(editing));
  };
  byId('shrinkBtn').onclick=()=>{
    if (app.pipeline.steps.length && !confirm('Replace current actions with Shrink video?')) return;
    const fields=app.tools.video.find(t=>t.name==='compress').params;
    const compression=fields.some(p=>p.name==='crf')?{crf:23}:{quality:'high'};
    if (fields.some(p=>p.name==='codec' && p.options.includes('hevc'))) compression.codec='hevc';
    document.querySelector('.utilities').open=false;
    app.pipeline.steps=[
      {id:'compress',tool:'video/compress',params:compression,input:{type:'upload'}},
      {id:'resize',tool:'video/resize',params:{preset:'480p'},input:{type:'previous'}}
    ];
    app.switchTab('upload');
    app.renderPipeline();
    app.syncToUrl(true);
  };
  for (const [id,input] of [['pickPhotos','photoInput'],['recordVideo','videoInput']]) {
    const picker=byId(input);
    byId(id).onclick=()=>picker.click();
    picker.onchange=()=>{
      if (picker.files.length) app.handleFilesSelect([...picker.files]);
      picker.value='';
    };
  }
  const controls = document.getElementById('deviceActions');
  const status = document.getElementById('deviceStatus');
  const add = (label,fn) => {
    const button = document.createElement('button');
    button.className='device-action';
    button.textContent=label;
    button.addEventListener('click',async()=>{
      status.textContent='';
      try { await fn(button); } catch(err) { status.textContent=err.message; }
    });
    controls.append(button);
  };
  const use = file => {
    app.switchTab('upload');
    app.handleFilesSelect([file]);
    status.textContent=file.name+' added to input';
    app.renderPipeline();
  };
  const stopTracks = stream => stream.getTracks().forEach(t=>t.stop());
  let recording,requesting=false;
  async function screenPreview(stream,select) {
    const video=document.createElement('video');
    video.srcObject=stream;
    video.muted=true;
    video.playsInline=true;
    await video.play();
    const canvas=document.createElement('canvas');
    const width=canvas.width=video.videoWidth;
    const height=canvas.height=video.videoHeight;
    if (!width || !height || width*height>32000000) throw Error('Choose a display or window up to 32 megapixels');
    const ctx=canvas.getContext('2d');
    ctx.drawImage(video,0,0);
    const snapshot=await new Promise(resolve=>canvas.toBlob(resolve));
    if (!snapshot) throw Error('Could not read screen pixels');
    if (!select) return {snapshot};
    const areas=await markup(snapshot,false,true,[],true);
    if (!areas) return null;
    if (!stream.getVideoTracks()[0]?.enabled || stream.getVideoTracks()[0].readyState==='ended') return null;
    const {left,top,width:w,height:h}=areas[0];
    canvas.width=w;
    canvas.height=h;
    const draw=()=>ctx.drawImage(video,left,top,w,h,0,0,w,h);
    draw();
    return {canvas,draw,video,width,height};
  }

  async function record(button,screen,camera=false,area=false) {
    if (recording) {
      if (button!==recording.button) throw Error('Stop the current recording first');
      if (recording.recorder.state!=='inactive') recording.recorder.stop();
      return;
    }
    if (requesting) return;
    requesting=true;
    let stream,cropped,timer;
    const label=[...button.childNodes];
    const cleanup=()=>{
      clearInterval(timer);
      if (stream) stopTracks(stream);
      if (cropped) stopTracks(cropped);
      button.replaceChildren(...label);
    };
    try {
      stream=screen ? await navigator.mediaDevices.getDisplayMedia({video:true,audio:true}) :
        await navigator.mediaDevices.getUserMedia({audio:true,video:camera});
      const crop=area?await screenPreview(stream,true):null;
      if (area && !crop) {cleanup();return;}
      if (crop) {
        // Only the selected canvas goes to MediaRecorder. Stop if the source
        // changes size so a new region cannot silently enter the recording.
        cropped=crop.canvas.captureStream(30);
        for (const track of stream.getAudioTracks()) cropped.addTrack(track);
      }
      const recorder=new MediaRecorder(cropped??stream);
      const chunks=[];
      let bytes=0;
      const stop=()=>{if(recorder.state!=='inactive') recorder.stop();};
      recorder.ondataavailable=e=>{
        chunks.push(e.data);
        bytes+=e.data.size;
        if (bytes>=490*1024*1024) stop();
      };
      recorder.onstop=()=>{
        cleanup();
        recording=null;
        const type=recorder.mimeType.split(';')[0] || (screen||camera?'video/webm':'audio/webm');
        const extension=type.endsWith('mp4') ? (screen||camera?'mp4':'m4a') : 'webm';
        if (bytes) use(new File(chunks, (camera?'camera.':area?'area.':screen?'screen.':'voice.')+extension,{type}));
      };
      (stream.getVideoTracks()[0]??stream.getAudioTracks()[0]).onended=stop;
      recorder.start(1000);
      if (crop) timer=setInterval(()=>{
        if (crop.video.videoWidth!==crop.width || crop.video.videoHeight!==crop.height) {stop();return;}
        crop.draw();
      },1000/30);
      recording={button,recorder};
      button.textContent='■ Stop recording';
    } catch(err) {cleanup();throw err;}
    finally {requesting=false;}
  }

  if (!window.localTools && navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
    const button=byId('recordVideo');
    button.onclick=()=>record(button,false,true).catch(error=>{status.textContent=error.message;});
  }
  if (navigator.mediaDevices?.getDisplayMedia) {
    const screenshot=async(ocr,area=false)=>{
      const stream=await navigator.mediaDevices.getDisplayMedia({video:true});
      try {
        const selection=await screenPreview(stream,area);
        if (!selection) return;
        const blob=selection.snapshot??await new Promise(resolve=>selection.canvas.toBlob(resolve));
        if (!blob) throw Error('Could not capture this region');
        if (ocr) {
          if (app.pipeline.steps.length || app.inputFiles.size) throw Error('Start a new pipeline before capturing text');
          app.addStep('image',app.tools.image.find(t=>t.name==='ocr'));
        }
        use(new File([blob],'screenshot.png',{type:'image/png'}));
      } finally { stopTracks(stream); }
    };
    add('Screenshot',()=>screenshot(false));
    add('Screenshot area',()=>screenshot(false,true));
    if (window.MediaRecorder && HTMLCanvasElement.prototype.captureStream)
      add('Record area',button=>record(button,true,false,true));
    if (app.tools.image?.some(t=>t.name==='ocr')) add('Capture text',()=>screenshot(true));
    if (window.MediaRecorder) add('Record screen',button=>record(button,true));
  }
  if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder) add('Record audio',button=>record(button,false));
  if (window.EyeDropper) add('Pick color',async()=>{
    const {sRGBHex}=await new EyeDropper().open();
    status.textContent=sRGBHex;
  });
  if (window.speechSynthesis) add('Speak text',()=>{
    speechSynthesis.cancel();
    if(app.inputText) speechSynthesis.speak(new SpeechSynthesisUtterance(app.inputText));
    else throw Error('Enter text in the Text tab first');
  });
  const camera=document.createElement('input');
  camera.type='file';
  camera.accept='image/*';
  camera.capture='environment';
  camera.multiple=true;
  camera.onchange=()=>{
    if (!camera.files.length) return;
    for (const file of camera.files) use(file);
    if (!app.pipeline.steps.length) app.addStep('pdf',app.tools.pdf.find(t=>t.name==='create'));
    camera.value='';
  };
  add('Scan to PDF',async()=>{
    if (!window.localTools?.scan) return camera.click();
    const pages = await window.localTools.scan();
    if (!pages) return camera.click();
    if (!pages.length) return;
    app.switchTab('upload');
    app.handleFilesSelect(pages);
    if (!app.pipeline.steps.length) app.addStep('pdf',app.tools.pdf.find(t=>t.name==='create'));
    status.textContent=pages.length+' scanned pages added';
  });
  add('Pick map coordinates',async()=>{
    const response=await fetch('/countries.json');
    if(!response.ok) throw Error('Map data unavailable');
    const world=await response.json();
    const countries=topojson.feature(world,world.objects.countries).features;
    const dialog=document.createElement('dialog');
    dialog.className='map-dialog';
    dialog.innerHTML='<h2>Pick coordinates</h2><p>Click points in travel order or select a country to zoom.</p><select aria-label="Zoom to country"><option value="">World</option></select><canvas width="1600" height="800"></canvas><output></output><form method="dialog"><button class="btn btn-ghost">Cancel</button><button value="use" class="btn btn-primary">Use points</button></form>';
    const canvas=dialog.querySelector('canvas');
    const ctx=canvas.getContext('2d');
    const select=dialog.querySelector('select');
    countries.sort((a,b)=>a.properties.name.localeCompare(b.properties.name));
    countries.forEach((country,i)=>select.add(new Option(country.properties.name,i)));
    let x=-180,y=90,scale=1600/360;
    const points=[];
    const draw=()=>{
      ctx.fillStyle='#152836';
      ctx.fillRect(0,0,1600,800);
      ctx.strokeStyle='#192a3c';
      for (const [i,country] of countries.entries()) {
        ctx.fillStyle=String(i)===select.value?'#8ed6c4':'#6084a2';
        const polygons=country.geometry.type==='Polygon'?[country.geometry.coordinates]:country.geometry.coordinates;
        for(const polygon of polygons){
          ctx.beginPath();
          for (const ring of polygon) {
            for (const [j,[lon,lat]] of ring.entries()) ctx[j?'lineTo':'moveTo']((lon-x)*scale,(y-lat)*scale);
            ctx.closePath();
          }
          ctx.fill('evenodd');
          ctx.stroke();
        }
      }
      ctx.fillStyle='#ffcc70';
      for (const [lat,lon] of points) {
        ctx.beginPath();ctx.arc((lon-x)*scale,(y-lat)*scale,8,0,2*Math.PI);ctx.fill();
      }
      dialog.querySelector('output').textContent=points.map(p=>p.join(', ')).join(' → ');
    };
    select.onchange=()=>{
      const coords=select.value===''?[[-180,-90],[180,90]]:countries[select.value].geometry.coordinates.flat(countries[select.value].geometry.type==='Polygon'?1:2);
      const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]);
      const [west,south,east,north]=[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
      scale=Math.min(1600/(east-west),800/(north-south));
      x=(west+east)/2-800/scale;y=(north+south)/2+400/scale;
      draw();
    };
    canvas.onclick=e=>{
      const rect=canvas.getBoundingClientRect();
      const lat=y-(e.clientY-rect.top)*800/rect.height/scale;
      const lon=x+(e.clientX-rect.left)*1600/rect.width/scale;
      if(Math.abs(lat)<=90 && Math.abs(lon)<=180) points.push([lat.toFixed(5),lon.toFixed(5)]);
      draw();
    };
    dialog.onclose=()=>{
      if(dialog.returnValue==='use' && points.length) {
        app.switchTab('text');
        document.getElementById('textInput').value=points.map(p=>p.join(',')).join('\n');
        app.handleTextInput();
        if (!app.pipeline.steps.length) app.addStep('developer',app.tools.developer.find(t=>t.name==='coordinates'));
      }
      dialog.remove();
    };
    document.body.append(dialog);
    dialog.showModal();
    draw();
  });
  add('Dead pixel test',async()=>{
    const pane=document.createElement('button');
    pane.className='test-screen';
    pane.setAttribute('aria-label','Click to cycle through five colors or press Escape to leave');
    const colors=['black','white','red','lime','blue'];
    pane.style.backgroundColor=colors.shift();
    pane.onclick=()=>{ if(colors.length) pane.style.backgroundColor=colors.shift(); else pane.remove(); };
    pane.onkeydown=e=>{if(e.key==='Escape') pane.remove();};
    document.body.append(pane);
    pane.focus();
    await pane.requestFullscreen?.();
  });
  add('Clean keyboard',async()=>{
    const pane=document.createElement('div');
    pane.className='test-screen cleaning';
    pane.tabIndex=-1;
    pane.setAttribute('role','dialog');
    pane.setAttribute('aria-label','Keyboard cleaning');
    pane.innerHTML='<div><p>Typing is paused in this window for <strong>60</strong> seconds.</p><p>System shortcuts still work. Click anywhere to finish.</p><button class="btn btn-secondary">Black screen</button></div>';
    const previous=document.activeElement;
    const block=e=>{e.preventDefault();e.stopImmediatePropagation();};
    const end=()=>{
      clearInterval(ticker);
      for (const event of events) document.removeEventListener(event,block,true);
      pane.remove();
      previous?.focus();
    };
    const events=['keydown','keyup','keypress','beforeinput','paste'];
    for (const event of events) document.addEventListener(event,block,true);
    const until=Date.now()+60000;
    const ticker=setInterval(()=>{
      const seconds=Math.ceil((until-Date.now())/1000);
      if (seconds<=0) end();
      else pane.querySelector('strong').textContent=seconds;
    },250);
    pane.querySelector('button').onclick=e=>{
      e.stopPropagation();
      pane.firstElementChild.hidden=true;
    };
    pane.onclick=end;
    document.body.append(pane);
    pane.focus();
    await pane.requestFullscreen?.().catch(()=>{});
  });

  // Opt-in clipboard history. Only entries explicitly pasted into this
  // field live in memory. No background clipboard monitoring or persistence.
  const history = document.createElement('select');
  history.hidden=true;
  history.setAttribute('aria-label','Saved snippets');
  history.onchange=()=>{
    if (!history.value) return;
    app.switchTab('text');
    document.getElementById('textInput').value=history.value;
    app.handleTextInput();
  };
  history.add(new Option('Clipboard history',''));
  controls.append(history);
  if(navigator.clipboard?.readText) add('Save clipboard text',async()=>{
    const value=await navigator.clipboard.readText();
    if (!value) throw Error('Clipboard is empty');
    history.add(new Option(value.slice(0,32),value));
    if (history.length>21) history.remove(1);
    history.hidden=false;
    status.textContent='Saved in this window until reload';
  });

  const search=document.getElementById('catalogSearch');
  const tabs=document.getElementById('catalogTabs');
  const grid=document.getElementById('catalogTools');
  const names = {
    'video/extract-video':'Mute video','video/replace-audio':'Replace audio','video/gif':'Video to GIF',
    'video/frames':'Extract frames','audio/cleanup':'Clean up audio','image/gif':'Images to GIF',
    'image/ocr':'Extract text from image','pdf/create':'Images to PDF','developer/qr':'QR code',
    'pdf/word':'PDF to Word','pdf/images':'PDF to images','pdf/fill':'Fill and flatten forms'
  };
  const categories=Object.keys(app.tools).filter(k=>app.tools[k].length);
  let filter='all';
  const items=Object.values(app.tools).flat();
  let before,after;
  app.openCatalog=(input,output)=>{
    before=input;
    after=output;
    search.value='';
    filter='all';
    draw();
  };
  function draw() {
    grid.replaceChildren();
    const query=search.value.toLowerCase().trim();
    const matched=items.filter(t=>{
      const id=t.category+'/'+t.name;
      return (filter==='all'||filter===t.category) &&
        (id+' '+(names[id]||'')+' '+t.description+' '+t.references.join(' ')).toLowerCase().replaceAll('-',' ').includes(query.replaceAll('-',' '));
    });
    for(const t of matched) {
      const id=t.category+'/'+t.name;
      const button=document.createElement('button');
      button.className='catalog-card';
      button.dataset.id=id;
      button.disabled=!!((before && !t.inputTypes.includes('binary') && !t.inputTypes.some(type=>before.includes(type))) ||
        (after && !after.includes('binary') && !after.includes(t.outputType) && !Object.values(t.outputByFormat ?? {}).some(type=>after.includes(type))));
      const caption=document.createElement('small');
      caption.textContent=t.category+'  /  '+t.outputType;
      const title=document.createElement('strong');
      title.textContent=names[id] || t.name.replaceAll('-',' ');
      const detail=document.createElement('span');
      detail.textContent=t.description;
      button.append(caption,title,detail);
      button.onclick=()=>{
        if(!app.pipeline.steps.length && !app.inputFiles.size && app.inputType!=='url') app.switchTab(t.inputTypes[0]==='text' && !t.multiInput ? 'text':'upload');
        app.addStep(t.category,t);
        app.insertIndex=null;
      };
      grid.append(button);
    }
    if(!matched.length) grid.textContent='No tools match this search.';
    for(const tab of tabs.children) tab.setAttribute('aria-pressed',String(filter===tab.textContent));
  }
  for (const category of ['all',...categories]) {
    const tab=document.createElement('button');
    tab.textContent=category;
    tab.onclick=()=>{filter=category;draw();};
    tabs.append(tab);
  }
  search.oninput=draw;
  document.addEventListener('keydown',e=>{
    if (e.key==='Escape') {
      menu.open=false;
      document.querySelectorAll('.modal').forEach(el=>el.classList.add('hidden'));
    }
    if ((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k') {
      e.preventDefault();
      app.showToolModal();
      search.select();
    }
  });
  draw();
}
