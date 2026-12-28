// A preview only reads the selected local file. The action stores geometry,
// so changing a mark doesn't create another copy of the source document.
function attachMarkup(app,step,content) {
  const place=step.tool==='pdf/add-field';
  const redact=place || step.tool.endsWith('/redact');
  const pdf=step.tool.startsWith('pdf/');
  const field=content.querySelector('[data-param="'+(redact?'regions':'strokes')+'"]');
  const open=document.createElement('button');
  open.className='btn btn-secondary markup-open';
  open.textContent=place?'Place field':redact?'Mark regions':pdf?'Draw signature':'Annotate image';
  content.prepend(open);
  open.onclick=async()=>{
    const file=(app.inputFiles.get(step.input?.fileId)??app.inputFiles.values().next().value)?.file;
    if (!file || app.inputType!=='upload') return alert('Choose a local file in Receive first.');
    if (document.getElementById('batchMode').checked && app.inputFiles.size>1)
      return alert('Turn off batch mode to mark a single file.');
    open.disabled=true;
    try {
      const value=await markup(file,pdf,redact,!place && field.value.trim()?JSON.parse(field.value):[],place);
      if (place && value) {
        for (const [key,n] of Object.entries(value[0])) {
          const param=content.querySelector('[data-param="'+key+'"]');
          param.value=n;
          param.dispatchEvent(new Event('change'));
        }
      } else if (value) {
        field.value=JSON.stringify(value);
        field.dispatchEvent(new Event('change'));
      }
    } catch(error) { alert(error.message); }
    finally { open.disabled=false; }
  };
}

async function markup(file,pdf,redact,marks,place=false) {
  const dialog=document.createElement('dialog');
  dialog.className='markup-dialog';
  dialog.innerHTML=`<div class="markup-bar">
    <button value="cancel">Cancel</button>
    <button value="back" aria-label="Previous page">‹</button><span></span>
    <button value="next" aria-label="Next page">›</button>
    <input aria-label="Ink color" type="color">
    <input aria-label="Line width" type="range" min="1" max="18">
    <button value="undo">Undo</button><button value="done">Apply</button>
    </div><canvas></canvas><p></p>`;
  const canvas=dialog.querySelector('canvas'),ctx=canvas.getContext('2d');
  const color=dialog.querySelector('[type=color]'),size=dialog.querySelector('[type=range]');
  const button=value=>dialog.querySelector('[value='+value+']');
  color.value=pdf?'#142e6a':'#ed3030';
  size.value=pdf?2:5;
  color.hidden=size.hidden=redact;
  dialog.querySelector('p').textContent=place && !pdf?'Drag over the part of the screen to capture. Apply to start.':place?'Drag a box for the new field. A new box replaces the previous one.':redact?'Drag boxes over sensitive areas. Review the exported file before sharing.':'Draw with a finger, stylus or mouse.';
  const background=document.createElement('canvas');
  const bg=background.getContext('2d');
  let library,doc,width,height,count=1,page=1,pending,anchor,pointer;
  function redraw() {
    ctx.drawImage(background,0,0);
    ctx.save();
    ctx.scale(canvas.width/width,canvas.height/height);
    for(const item of pending?[...marks,pending]:marks) {
      if (pdf && item.page!==page) continue;
      if (redact) {
        ctx.fillStyle=place?'#2088f877':'black';
        ctx.fillRect(item.left,item.top,item.width,item.height);
      } else {
        ctx.beginPath();
        ctx.lineWidth=item.size;
        ctx.lineCap=ctx.lineJoin='round';
        ctx.strokeStyle=item.color;
        ctx.moveTo(...item.points[0]);
        for(const point of item.points) ctx.lineTo(...point);
        ctx.stroke();
      }
    }
    ctx.restore();
    button('undo').disabled=button('done').disabled=!marks.length;
  }
  async function render() {
    if (pdf) {
      button('next').disabled=button('back').disabled=true;
      const current=doc.getPage(page-1);
      try {
        const dims=current.getOriginalSize();
        width=dims.originalWidth;height=dims.originalHeight;
        const scale=Math.min(2,2000/Math.max(width,height));
        const bitmap=await current.render({scale,render:'bitmap',colorSpace:'RGBA',renderFormFields:true});
        background.width=bitmap.width;background.height=bitmap.height;
        bg.putImageData(new ImageData(new Uint8ClampedArray(bitmap.data),bitmap.width,bitmap.height),0,0);
      } finally { current.close(); }
    } else {
      const bitmap=await createImageBitmap(file);
      try {
        width=bitmap.width;height=bitmap.height;
        const scale=Math.min(1,2000/Math.max(width,height));
        background.width=Math.max(1,Math.round(width*scale));
        background.height=Math.max(1,Math.round(height*scale));
        bg.drawImage(bitmap,0,0,background.width,background.height);
      } finally { bitmap.close(); }
    }
    canvas.width=background.width;canvas.height=background.height;
    button('back').hidden=button('next').hidden=count===1;
    button('back').disabled=page===1;
    button('next').disabled=page===count;
    dialog.querySelector('span').textContent=pdf?page+' / '+count:'';
    redraw();
  }
  function point(event) {
    const rect=canvas.getBoundingClientRect();
    return [Math.max(0,Math.min(width,(event.clientX-rect.left)*width/rect.width)),
      Math.max(0,Math.min(height,(event.clientY-rect.top)*height/rect.height))];
  }
  canvas.onpointerdown=e=>{
    if (pending || e.button!==0) return;
    pointer=e.pointerId;
    canvas.setPointerCapture(pointer);
    anchor=point(e);
    pending=redact?{page}:{page,size:Number(size.value),color:color.value,points:[anchor]};
  };
  canvas.onpointermove=e=>{
    if (pointer!==e.pointerId || !pending) return;
    const [x,y]=point(e);
    if (redact) {
      const left=Math.floor(Math.min(x,anchor[0])),top=Math.floor(Math.min(y,anchor[1]));
      pending={page,left,top,width:Math.min(width,Math.ceil(Math.max(anchor[0],x)))-left,
        height:Math.min(height,Math.ceil(Math.max(anchor[1],y)))-top};
    } else pending.points.push([x,y]);
    redraw();
  };
  canvas.onpointerup=e=>{
    if (!pending || e.pointerId!==pointer) return;
    canvas.onpointermove(e);
    if (place && pending.width>=5 && pending.height>=5) marks.splice(0,marks.length,pending);
    if (!place && (!redact || (pending.width>0 && pending.height>0))) marks.push(pending);
    pending=null;
    redraw();
  };
  canvas.onpointercancel=()=>{pending=null;redraw();};
  try {
    if (pdf) {
      const {PDFiumLibrary}=await import('/index.esm.browser.js');
      library=await PDFiumLibrary.init({wasmBinary:await (await fetch('/pdfium.wasm')).arrayBuffer()});
      doc=await library.loadDocument(new Uint8Array(await file.arrayBuffer()));
      count=doc.getPageCount();
    }
    await render();
    document.body.append(dialog);
    dialog.showModal();
    return await new Promise((resolve,reject)=>{
      dialog.onclose=()=>resolve(dialog.returnValue==='done'?marks:null);
      dialog.onclick=async event=>{
        if (pending) return;
        const action=event.target.value;
        if (action==='done' || action==='cancel') dialog.close(action);
        if (action==='undo') {marks.pop();redraw();}
        if (action==='back' || action==='next') {
          page+=action==='back'?-1:1;
          try { await render(); } catch(error) { reject(error); }
        }
      };
    });
  } finally {
    dialog.remove();
    doc?.destroy();library?.destroy();
  }
}
