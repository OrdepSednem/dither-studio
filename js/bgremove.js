"use strict";

// U²-Net-small predicts just an alpha mask. Colour pixels are always taken
// from the original, never from an AI-generated image.
function bgInputTensor(rgba, size=320){
  const n=size*size, out=new Float32Array(3*n);
  if(rgba.length!==4*n)throw Error('Unexpected image dimensions');
  let peak=1;
  for(let i=0;i<rgba.length;i+=4)for(let c=0;c<3;c++)peak=Math.max(peak,rgba[i+c]);
  const mean=[.485,.456,.406],std=[.229,.224,.225];
  for(let c=0;c<3;c++)for(let i=0;i<n;i++)out[c*n+i]=(rgba[4*i+c]/peak-mean[c])/std[c];
  return out;
}
function bgNormalizeMask(values,size=320){
  if(values.length!==size*size)throw Error('Unexpected AI mask dimensions');
  let lo=Infinity,hi=-Infinity;
  for(const value of values){
    if(!Number.isFinite(value))throw Error('Invalid AI mask');
    lo=Math.min(lo,value);hi=Math.max(hi,value);
  }
  if(hi-lo<.001)throw Error('AI did not identify a subject. Try manual editing.');
  return Uint8ClampedArray.from(values,v=>Math.round(255*(v-lo)/(hi-lo)));
}
function bgMaskCanvas(alpha,w,h){
  const cv=canvas(w,h),ctx=cv.getContext('2d'),image=ctx.createImageData(w,h);
  if(alpha.length!==w*h)throw Error('Invalid mask dimensions');
  for(let i=0;i<alpha.length;i++){
    image.data[i*4]=image.data[i*4+1]=image.data[i*4+2]=255;
    image.data[i*4+3]=alpha[i];
  }
  ctx.putImageData(image,0,0);
  return cv;
}
function bgStroke(ctx,stroke,w,h){
  const diameter=stroke.size*Math.min(w,h);
  ctx.save();
  ctx.globalCompositeOperation=stroke.mode==='erase'?'destination-out':'source-over';
  ctx.strokeStyle=ctx.fillStyle='#fff';
  ctx.lineWidth=diameter;ctx.lineCap=ctx.lineJoin='round';
  const p=stroke.points;
  if(p.length===1){ctx.beginPath();ctx.arc(p[0].x*w,p[0].y*h,diameter/2,0,Math.PI*2);ctx.fill();}
  else{ctx.beginPath();ctx.moveTo(p[0].x*w,p[0].y*h);
    for(let i=1;i<p.length;i++)ctx.lineTo(p[i].x*w,p[i].y*h);ctx.stroke();}
  ctx.restore();
}
function bgCompose(target,original,baseMask,strokes,mask){
  const w=target.width,h=target.height;
  mask=mask||canvas(w,h);
  if(mask.width!==w)mask.width=w;
  if(mask.height!==h)mask.height=h;
  const m=mask.getContext('2d');
  m.clearRect(0,0,w,h);
  m.imageSmoothingQuality='high';
  m.drawImage(baseMask,0,0,w,h);
  for(const stroke of strokes)bgStroke(m,stroke,w,h);
  const c=target.getContext('2d');
  c.clearRect(0,0,w,h);
  c.imageSmoothingQuality='high';
  c.drawImage(original,0,0,w,h);
  c.save();
  // Multiplication preserves any alpha already present in the input PNG.
  c.globalCompositeOperation='destination-in';c.drawImage(mask,0,0);c.restore();
  return target;
}

// Kept inside a Blob worker so the portable HTML also works without extra
// files. Only code and model weights are fetched; image data stays in memory.
function bgWorkerMain(){
  const CDN='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
  const MODEL='https://huggingface.co/nfa04/u2netp-onnx/resolve/8e72726f035efc3d1918c96b020d536f2b69ba0c/u2netp.onnx';
  const SHA='309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8';
  let ort,session;
  const status=(message,progress)=>postMessage({type:'status',message,progress});
  async function getModel(){
    const cache=await (self.caches?.open('laser-dither-bg-v1')??Promise.resolve(null)).catch(()=>null);
    let response=await cache?.match(MODEL);
    const cached=!!response;
    if(!response){
      status('Downloading AI model (4.6 MB)…');
      response=await fetch(MODEL,{credentials:'omit',referrerPolicy:'no-referrer'});
    }
    if(!response.ok)throw Error('Model download failed ('+response.status+')');
    const copy=!cached&&cache?response.clone():null;
    const bytes=await response.arrayBuffer();
    if(bytes.byteLength!==4574861)throw Error('Unexpected model file size');
    if(!self.crypto?.subtle)throw Error('Open the studio over HTTPS or localhost for verified model downloads.');
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==SHA){await cache?.delete(MODEL);throw Error('Model integrity check failed');}
    if(copy)try{await cache.put(MODEL,copy);}catch{}
    return bytes;
  }
  self.onmessage=async({data})=>{
    if(data.type!=='run')return;
    try{
      if(!session){
        status('Loading local AI runtime…');
        ort=await import(CDN+'ort.wasm.min.mjs');
        ort.env.wasm.wasmPaths=CDN;
        ort.env.wasm.numThreads=1;
        ort.env.wasm.proxy=false;
        const bytes=await getModel();
        status('Initializing AI model…');
        session=await ort.InferenceSession.create(bytes,{executionProviders:['wasm']});
      }
      status('Finding subject locally…');
      const tensor=new ort.Tensor('float32',bgInputTensor(new Uint8ClampedArray(data.rgba)),[1,3,320,320]);
      const results=await session.run({[session.inputNames[0]]:tensor});
      const mask=bgNormalizeMask(results[session.outputNames[0]].data);
      postMessage({type:'result',alpha:mask.buffer},[mask.buffer]);
    }catch(error){postMessage({type:'error',message:error?.message||String(error)});}
  };
}

if(typeof document!=='undefined')(()=>{
  const dialog=$('bgPanel'), preview=$('bgPreview'), origView=$('bgOriginal');
  const progress=$('bgProgress'), message=$('bgStatus');
  let original=null, layer=null, baseMask=null, strokes=[], drawing=null, mode='erase';
  let worker=null, workerUrl=null, revision=0, busy=false, frame=0, timeout=0;
  let previewMask=canvas(1,1);
  function setStatus(s,loading=false){
    message.textContent=s;
    progress.hidden=!loading;
    if(loading)progress.removeAttribute('value');
  }
  function stopWorker(){
    if(timeout)clearTimeout(timeout);timeout=0;
    worker?.terminate();worker=null;
    if(workerUrl)URL.revokeObjectURL(workerUrl);workerUrl=null;
  }
  function controls(){
    $('bgRun').disabled=!original||busy;
    $('bgFile').disabled=busy;
    $('bgSelected').disabled=busy||!currentImage();
    $('bgWorkspace').hidden=!original;
    $('bgTools').hidden=!baseMask;
    $('bgManual').disabled=!original||busy||!!baseMask;
    $('bgApply').disabled=!baseMask||busy;
    $('bgSave').disabled=!baseMask||busy;
    $('bgKeep').disabled=!original||busy;
    $('bgUndo').disabled=!strokes.length||busy;
    $('bgReset').disabled=!strokes.length||busy;
    $('bgApply').textContent=layer?'Replace selected layer':'Import cutout';
    $('bgKeep').textContent=layer?'Keep layer unchanged':'Import original';
  }
  function clearSource(){
    revision++;busy=false;
    original=layer=baseMask=drawing=null;strokes=[];
    origView.width=origView.height=preview.width=preview.height=1;
    previewMask.width=previewMask.height=1;
    $('bgFile').value='';
    setStatus('Choose a photo to begin.');controls();
  }
  function render(){
    frame=0;if(!original)return;
    if(baseMask)bgCompose(preview,original.image,baseMask,strokes,previewMask);
    else{const c=preview.getContext('2d');c.clearRect(0,0,preview.width,preview.height);c.drawImage(original.image,0,0,preview.width,preview.height);}
    controls();
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(render);}
  function setSource(decoded,selected=null){
    const im=decoded.image,w=im.naturalWidth,h=im.naturalHeight;
    if(!w||!h||w*h>24000000||Math.max(w,h)>8192)throw Error('Use an image up to 24 megapixels and 8192 pixels per side.');
    original=decoded;layer=selected;baseMask=drawing=null;strokes=[];
    const scale=Math.min(1,900/Math.max(w,h));
    preview.width=origView.width=Math.max(1,Math.round(w*scale));preview.height=origView.height=Math.max(1,Math.round(h*scale));
    origView.getContext('2d').drawImage(im,0,0,origView.width,origView.height);
    setStatus('Ready. Click Remove background to analyze '+decoded.name+'.');
    render();
  }
  $('bgOpen').onclick=()=>{clearSource();dialog.showModal();$('bgFile').focus();};
  $('bgClose').onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
    if(dialog.open)return;
    if(busy)stopWorker();
    clearSource();
  });
  async function loadFile(file){
    if(!file||busy)return;
    const token=++revision;original=layer=baseMask=null;strokes=[];controls();
    try{
      const decoded=await readImage(file);
      if(token===revision&&dialog.open)setSource(decoded);
    }catch(error){if(token===revision)setStatus('Could not open photo: '+error.message);}
  }
  $('bgFile').onchange=e=>loadFile(e.target.files[0]);
  $('bgSelected').onclick=()=>{
    if(busy)return;
    const selected=currentImage();if(!selected)return;
    revision++;
    try{setSource({image:selected.image,name:selected.name},selected);}
    catch(error){setStatus(error.message);}
  };
  dialog.addEventListener('paste',e=>{
    e.stopPropagation();
    const file=Array.from(e.clipboardData?.files||[]).find(f=>f.type.startsWith('image/'));
    if(file){e.preventDefault();loadFile(file);}
  });
  dialog.addEventListener('dragover',e=>{e.preventDefault();e.stopPropagation();});
  dialog.addEventListener('drop',e=>{
    e.preventDefault();e.stopPropagation();
    const file=Array.from(e.dataTransfer?.files||[]).find(f=>f.type.startsWith('image/'));
    if(file)loadFile(file);
  });
  function failure(error){
    busy=false;stopWorker();
    setStatus('Could not run local AI: '+error+'. Retry or edit the mask manually.');
    controls();
  }
  function startWorker(){
    if(worker)return;
    const code=[bgInputTensor.toString(),bgNormalizeMask.toString(),'('+bgWorkerMain.toString()+')();'].join('\n');
    workerUrl=URL.createObjectURL(new Blob([code],{type:'text/javascript'}));
    worker=new Worker(workerUrl,{type:'module'});
  }
  $('bgRun').onclick=()=>{
    if(!original||busy)return;
    const token=++revision;
    busy=true;controls();setStatus('Starting local AI…',true);
    try{
      startWorker();
      const input=canvas(320,320),c=input.getContext('2d',{willReadFrequently:true});
      // Flatten only the analysis copy; the full-size RGB and original alpha
      // are not modified by inference.
      c.fillStyle='#fff';c.fillRect(0,0,320,320);c.imageSmoothingQuality='high';
      c.drawImage(original.image,0,0,320,320);
      const rgba=c.getImageData(0,0,320,320).data;
      worker.onmessage=({data})=>{
        if(token!==revision||!dialog.open)return;
        if(data.type==='status'){setStatus(data.message,true);return;}
        clearTimeout(timeout);timeout=0;
        if(data.type==='error'){failure(data.message);return;}
        try{
          if(data.type!=='result')throw Error('Unexpected AI response');
          baseMask=bgMaskCanvas(new Uint8ClampedArray(data.alpha),320,320);strokes=[];
          busy=false;setStatus('Review the cutout. Erase or restore any missed areas.');render();
        }catch(error){failure(error.message);}
      };
      worker.onerror=e=>{if(token===revision&&dialog.open)failure(e.message||'AI worker could not start');};
      timeout=setTimeout(()=>{if(token===revision&&busy)failure('AI took too long to respond');},180000);
      worker.postMessage({type:'run',rgba:rgba.buffer},[rgba.buffer]);
    }catch(error){failure(error.message);}
  };
  $('bgManual').onclick=()=>{
    if(!original||busy||baseMask)return;
    baseMask=bgMaskCanvas(Uint8ClampedArray.of(255),1,1);strokes=[];
    setStatus('Manual mask: paint to erase parts of the original photo.');render();
  };
  function chooseMode(next){
    mode=next;
    $('bgErase').setAttribute('aria-pressed',String(mode==='erase'));
    $('bgRestore').setAttribute('aria-pressed',String(mode==='restore'));
  }
  $('bgErase').onclick=()=>chooseMode('erase');
  $('bgRestore').onclick=()=>chooseMode('restore');
  function point(e){
    const r=preview.getBoundingClientRect();
    return {x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))};
  }
  preview.onpointerdown=e=>{
    if(!baseMask||busy||drawing||e.button!==0)return;
    e.preventDefault();preview.setPointerCapture(e.pointerId);
    drawing={id:e.pointerId,mode,size:Number($('bgSize').value)/100,points:[point(e)]};
    strokes.push(drawing);schedule();
  };
  preview.onpointermove=e=>{if(drawing?.id===e.pointerId){drawing.points.push(point(e));schedule();}};
  function end(e){if(drawing?.id===e.pointerId){drawing=null;schedule();}}
  preview.onpointerup=end;preview.onpointercancel=end;preview.onlostpointercapture=end;
  $('bgUndo').onclick=()=>{if(!busy){drawing=null;strokes.pop();render();}};
  $('bgReset').onclick=()=>{if(!busy){drawing=null;strokes=[];render();}};
  function cutoutBlob(){
    const im=original.image,out=canvas(im.naturalWidth,im.naturalHeight);
    bgCompose(out,im,baseMask,strokes);
    return new Promise((resolve,reject)=>out.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png'));
  }
  async function deliver(save){
    if(!original||!baseMask||busy)return;
    const token=++revision;
    busy=true;controls();setStatus('Preparing full-resolution PNG…',true);
    try{
      const name=original.name.replace(/\.[^.]+$/,'')+'-no-bg.png',blob=await cutoutBlob();
      if(token!==revision||!dialog.open)return;
      if(save){
        const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();
        setTimeout(()=>URL.revokeObjectURL(url),10000);
        setStatus('Transparent PNG downloaded.');
      }else{
        const decoded=await readImage(new File([blob],name,{type:'image/png'}));
        if(token!==revision||!dialog.open)return;
        if(layer&&state.layers.includes(layer)){
          layer.image=decoded.image;layer.name=decoded.name;imageCache.delete(layer);selectLayer(layer);requestPreview();
        }else await addImages([Promise.resolve(decoded)]);
        busy=false;dialog.close();return;
      }
    }catch(error){if(token===revision)setStatus('Could not prepare PNG: '+error.message);}
    if(token===revision){busy=false;controls();}
  }
  $('bgSave').onclick=()=>deliver(true);
  $('bgApply').onclick=()=>deliver(false);
  $('bgKeep').onclick=()=>{
    if(!original||busy)return;
    const source=original,selected=layer;
    dialog.close();
    if(!selected)addImages([Promise.resolve(source)]);
  };
})();
