"use strict";
/* ---------------- dither kernels ---------------- */
const KERNELS = {
  floyd:     {d:16, k:[[1,0,7],[-1,1,3],[0,1,5],[1,1,1]]},
  jarvis:    {d:48, k:[[1,0,7],[2,0,5],[-2,1,3],[-1,1,5],[0,1,7],[1,1,5],[2,1,3],[-2,2,1],[-1,2,3],[0,2,5],[1,2,3],[2,2,1]]},
  stucki:    {d:42, k:[[1,0,8],[2,0,4],[-2,1,2],[-1,1,4],[0,1,8],[1,1,4],[2,1,2],[-2,2,1],[-1,2,2],[0,2,4],[1,2,2],[2,2,1]]},
  atkinson:  {d:8,  k:[[1,0,1],[2,0,1],[-1,1,1],[0,1,1],[1,1,1],[0,2,1]]},
  burkes:    {d:32, k:[[1,0,8],[2,0,4],[-2,1,2],[-1,1,4],[0,1,8],[1,1,4],[2,1,2]]},
  sierra:    {d:32, k:[[1,0,5],[2,0,3],[-2,1,2],[-1,1,4],[0,1,5],[1,1,4],[2,1,2],[-1,2,2],[0,2,3],[1,2,2]]},
  sierra2:   {d:16, k:[[1,0,4],[2,0,3],[-2,1,1],[-1,1,2],[0,1,3],[1,1,2],[2,1,1]]},
  sierralite:{d:4,  k:[[1,0,2],[-1,1,1],[0,1,1]]},
};

const BAYER8 = [
  [ 0,32, 8,40, 2,34,10,42],[48,16,56,24,50,18,58,26],
  [12,44, 4,36,14,46, 6,38],[60,28,52,20,62,30,54,22],
  [ 3,35,11,43, 1,33, 9,41],[51,19,59,27,49,17,57,25],
  [15,47, 7,39,13,45, 5,37],[63,31,55,23,61,29,53,21]];

const DOT8 = [ // clustered-dot halftone
  [24,10,12,26,35,47,49,37],[ 8, 0, 2,14,45,59,61,51],
  [22, 6, 4,16,43,57,63,53],[30,20,18,28,33,41,55,39],
  [34,46,48,36,25,11,13,27],[44,58,60,50, 9, 1, 3,15],
  [42,56,62,52,23, 7, 5,17],[32,40,54,38,31,21,19,29]];

/* serpentine error diffusion; mask==0 pixels are treated as fixed white */
function errorDiffuse(gray, W, H, mask, kernel, rows = H, rowOffset = 0){
  const {d, k} = kernel;
  const burn = new Uint8Array(W*rows);
  for (let y=0; y<rows; y++){
    const rtl = ((y+rowOffset) & 1) === 1;
    for (let i=0; i<W; i++){
      const x = rtl ? W-1-i : i;
      const idx = y*W + x;
      if (!mask[idx]) continue;
      const old = gray[idx];
      const isBurn = old < 128;
      if (isBurn) burn[idx] = 1;
      const err = old - (isBurn ? 0 : 255);
      for (let j=0; j<k.length; j++){
        const dx = rtl ? -k[j][0] : k[j][0];
        const nx = x+dx, ny = y+k[j][1];
        if (nx<0||nx>=W||ny>=H) continue;
        const nidx = ny*W+nx;
        if (!mask[nidx]) continue;
        gray[nidx] += err * k[j][2] / d;
      }
    }
  }
  return burn;
}

function orderedDither(gray, W, H, mask, matrix, rowOffset = 0){
  const burn = new Uint8Array(W*H);
  for (let y=0; y<H; y++){
    const mrow = matrix[(y+rowOffset) & 7];
    for (let x=0; x<W; x++){
      const idx=y*W+x;
      if (!mask[idx]) continue;
      const t = (mrow[x & 7]+0.5)*255/64;
      if (gray[idx] < t) burn[idx]=1;
    }
  }
  return burn;
}

function thresholdDither(gray, W, H, mask){
  const burn = new Uint8Array(W*H);
  for (let i=0;i<gray.length;i++)
    if (mask[i] && gray[i] < 128) burn[i]=1;
  return burn;
}

/* ---------------- blur (3x box approx of gaussian) ---------------- */
function boxesForGauss(sigma, n){
  const wIdeal = Math.sqrt((12*sigma*sigma/n)+1);
  let wl = Math.floor(wIdeal); if (wl%2===0) wl--;
  const wu = wl+2;
  const m = Math.round((12*sigma*sigma - n*wl*wl - 4*n*wl - 3*n)/(-4*wl - 4));
  const sizes=[];
  for (let i=0;i<n;i++) sizes.push(i<m?wl:wu);
  return sizes;
}
function boxBlurH(src, dst, W, H, r){
  const iarr = 1/(r+r+1);
  for (let y=0;y<H;y++){
    const off=y*W;
    let acc = src[off]*(r+1);
    for (let j=0;j<r;j++) acc += src[off+Math.min(j,W-1)];
    for (let x=0;x<W;x++){
      acc += src[off+Math.min(x+r,W-1)] - src[off+Math.max(x-r-1,0)];
      dst[off+x] = acc*iarr;
    }
  }
}
function boxBlurV(src, dst, W, H, r){
  const iarr = 1/(r+r+1);
  for (let x=0;x<W;x++){
    let acc = src[x]*(r+1);
    for (let j=0;j<r;j++) acc += src[Math.min(j,H-1)*W+x];
    for (let y=0;y<H;y++){
      acc += src[Math.min(y+r,H-1)*W+x] - src[Math.max(y-r-1,0)*W+x];
      dst[y*W+x] = acc*iarr;
    }
  }
}
function gaussianBlur(arr, W, H, sigma){
  if (sigma <= 0) return arr.slice();
  const a = arr.slice(), b = new Float32Array(arr.length);
  const boxes = boxesForGauss(sigma, 3);
  for (const size of boxes){
    const r = (size-1)/2 | 0;
    boxBlurH(a, b, W, H, r);
    boxBlurV(b, a, W, H, r);
  }
  return a;
}


/* Photo enhancement: global, crop-aware histogram + material tone curve.
   Profiles are conservative starting points, not measured laser calibration. */
const PHOTO_PROFILES = {
  mdf:     {gamma:1.13, contrast:0.65, detail:0.42},
  mdfwhite:{gamma:1.13, contrast:0.65, detail:0.42},
  birch:   {gamma:1.25, contrast:0.75, detail:0.52},
  rimu:    {gamma:1.32, contrast:0.58, detail:0.40},
  slate:   {gamma:1.10, contrast:0.85, detail:0.55},
  acrylic: {gamma:1.15, contrast:0.78, detail:0.42},
  leather: {gamma:1.24, contrast:0.58, detail:0.35},
  cork:    {gamma:1.30, contrast:0.52, detail:0.28},
  glass:   {gamma:1.20, contrast:0.72, detail:0.38},
  alu:     {gamma:1.05, contrast:0.80, detail:0.48},
  tile:    {gamma:1.08, contrast:0.82, detail:0.48},
};
const clamp01 = v => Math.max(0,Math.min(1,v));
const luma = (r,g,b) => 0.2126*r + 0.7152*g + 0.0722*b;

function photoHistogram(img){
  const hist = new Uint32Array(256);
  let count = 0;
  for (let j=0;j<img.data.length;j+=4){
    if (img.data[j+3] < 128) continue;
    hist[Math.round(luma(img.data[j],img.data[j+1],img.data[j+2]))]++;
    count++;
  }
  if (!count) return {low:0,high:255,count};
  function quantile(q){
    const target = Math.max(1,Math.ceil(q*count));
    let sum = 0;
    for (let i=0;i<256;i++){
      sum += hist[i];
      if (sum >= target) return i;
    }
    return 255;
  }
  return {low:quantile(.01),high:quantile(.99),count};
}

function photoToneOffset(x,settings){
  const offsets = [0,settings.shadows||0,settings.midtones||0,settings.highlights||0,0];
  const index = Math.min(3,Math.floor(x*4));
  const t = x*4-index, u = t*t*(3-2*t);
  return (offsets[index]*(1-u)+offsets[index+1]*u)*.0012;
}

function photoToneLut(settings,stats,material){
  const profile = PHOTO_PROFILES[material] || PHOTO_PROFILES.birch;
  const amount = settings.autoEnhance ? clamp01((settings.autoStrength ?? 70)/100) : 0;
  const lut = new Float32Array(256);
  const low = stats?.low ?? 0, high = stats?.high ?? 255;
  const range = high-low;
  // Do not amplify noise in near-uniform images. Ramp correction in gradually.
  const stretch = profile.contrast*amount*clamp01((range-24)/80);
  for (let v=0;v<256;v++){
    let x = v/255;
    if (stretch > 0) x += (clamp01((v-low)/range)-x)*stretch;
    // Compensate in engraving polarity (white means no burn).
    if (amount > 0){
      const burnLight = settings.invert ? 1-x : x;
      const corrected = Math.pow(burnLight,1/profile.gamma);
      x += ((settings.invert ? 1-corrected : corrected)-x)*amount;
    }
    lut[v] = clamp01(x+photoToneOffset(x,settings))*255;
  }
  return lut;
}

function photoDetail(settings,material){
  const profile = PHOTO_PROFILES[material] || PHOTO_PROFILES.birch;
  const strength = settings.autoEnhance ? clamp01((settings.autoStrength ?? 70)/100) : 0;
  return {sigma:1.2,amount:profile.detail*strength};
}

// Normalized convolution excludes hidden pixels at transparent/cropped edges.
function maskedGaussian(gray,mask,W,H,sigma){
  const values = new Float32Array(gray.length);
  for (let i=0;i<gray.length;i++) if (mask[i]) values[i]=gray[i];
  const blurred = gaussianBlur(values,W,H,sigma);
  const weights = gaussianBlur(Float32Array.from(mask),W,H,sigma);
  for (let i=0;i<gray.length;i++) blurred[i] = weights[i]>1e-6 ? blurred[i]/weights[i] : gray[i];
  return blurred;
}

/* One Click Engrave: deterministic model-free photo analysis and recipe selection.
   Density targets are heuristic material starting points, not laser calibration. */
const SMART_MATERIALS = {
  mdf:{maxBurn:.54,stretch:.85,detail:.65},
  mdfwhite:{maxBurn:.54,stretch:.85,detail:.65,maxGamma:6},
  birch:{maxBurn:.52,stretch:.80,detail:.60},
  rimu:{maxBurn:.50,stretch:.72,detail:.55},
  slate:{maxBurn:.64,stretch:.82,detail:.60},
  acrylic:{maxBurn:.57,stretch:.78,detail:.50},
  leather:{maxBurn:.48,stretch:.68,detail:.45},
  cork:{maxBurn:.46,stretch:.65,detail:.40},
  glass:{maxBurn:.55,stretch:.72,detail:.50},
  alu:{maxBurn:.65,stretch:.84,detail:.60},
  tile:{maxBurn:.58,stretch:.80,detail:.55}
};

function smartStats(gray,mask){
  const hist = new Uint32Array(256);
  let count=0,sum=0;
  for(let i=0;i<gray.length;i++) if(mask[i]){
    const v=Math.round(gray[i]);hist[v]++;count++;sum+=v;
  }
  function quantile(q){
    if (!count) return 0;
    let n=0;for(let i=0;i<256;i++){n+=hist[i];if(n>=Math.max(1,count*q))return i;}
    return 255;
  }
  let occupied=0,extremes=0;
  for(let i=0;i<256;i++){
    if(hist[i]>=Math.max(1,count*.0005))occupied++;
    if(i<=5||i>=250)extremes+=hist[i];
  }
  return {hist,count,mean:count?sum/count:255,low:quantile(.01),median:quantile(.5),
    high:quantile(.99),occupied,extremes:count?extremes/count:1};
}
function smartToneLut(stats,stretch,gamma,invert){
  const lut=new Float32Array(256), range=stats.high-stats.low;
  for(let v=0;v<256;v++){
    // The analysis uses engraving polarity, where white is no burn.
    const input=invert?255-v:v;
    let x=input/255;
    if(range>20)x+=(clamp01((input-stats.low)/range)-x)*stretch;
    const result=Math.pow(clamp01(x),1/gamma)*255;
    lut[v]=invert?255-result:result;
  }
  return lut;
}
function smartCoverage(stats,gamma,stretch){
  const lut=smartToneLut(stats,stretch,gamma,false);
  let sum=0;for(let i=0;i<256;i++)sum+=stats.hist[i]*(1-lut[i]/255);
  return stats.count?sum/stats.count:0;
}
// White MDF calibration v3.1: one confirmed engraving series on a very dark
// photo suggests a lower density limit. Interpolate up to the original limit
// for brighter photos; never force a light photo to burn more dots.
function smartTargetCoverage(stats,material,profile){
  const original=1-stats.mean/255;
  if(material!=='mdfwhite')return Math.min(original,profile.maxBurn);
  const position=clamp01((stats.mean-35)/(120-35));
  return Math.min(original,.35+(.54-.35)*position);
}
function smartGamma(stats,stretch,target,maxGamma=3.5){
  let low=.65,high=maxGamma;
  for(let i=0;i<18;i++){
    const mid=(low+high)/2;
    if(smartCoverage(stats,mid,stretch)>target)low=mid;else high=mid;
  }
  return (low+high)/2;
}
function smartLocalContrast(gray,mask,W,H,sigma,amount){
  if(amount<=0||sigma<.5)return gray;
  const blur=maskedGaussian(gray,mask,W,H,sigma);
  for(let i=0;i<gray.length;i++) if(mask[i]){
    const delta=gray[i]-blur[i];
    gray[i]=Math.max(0,Math.min(255,gray[i]+Math.sign(delta)*Math.max(0,Math.abs(delta)-1)*amount));
  }
  return gray;
}
function smartDotMetrics(burn,gray,mask,W,H,reference,target){
  // Compare dot coverage after averaging, not raw on/off pixels.
  const rendered=maskedGaussian(Float32Array.from(burn,v=>255*(1-v)),mask,W,H,1.5);
  const desired=maskedGaussian(gray,mask,W,H,1.5);
  let dots=0,error=0,clipped=0,edge=0,edgeRef=0,n=0,edges=0;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=y*W+x;if(!mask[i])continue;
    n++;dots+=burn[i];error+=Math.abs(rendered[i]-desired[i]);
    if((gray[i]<5||gray[i]>250)&&reference[i]>8&&reference[i]<247)clipped++;
    if(x&&mask[i-1]){
      edge+=Math.min(45,Math.abs(rendered[i]-rendered[i-1]));
      edgeRef+=Math.min(45,Math.abs(reference[i]-reference[i-1]));edges++;
    }
    if(y&&mask[i-W]){
      edge+=Math.min(45,Math.abs(rendered[i]-rendered[i-W]));
      edgeRef+=Math.min(45,Math.abs(reference[i]-reference[i-W]));edges++;
    }
  }
  if(!n)return {score:0,coverage:0};
  const coverage=dots/n;
  // Penalize over-dense dots and newly clipped tones, and reward useful
  // local contrast only up to the reference detail level.
  const fidelity=error/n/255;
  const detailLoss=edges?Math.max(0,edgeRef-edge)/(edges*45):0;
  const score=2.2*Math.abs(coverage-target)+1.4*clipped/n+2*fidelity+1.6*detailLoss;
  return {score,coverage};
}

function chooseSmartRecipe(img,{material='mdf',invert=false,dpi=254,widthMm=64,heightMm=64} = {}){
  const W=img.width,H=img.height,mask=new Uint8Array(W*H),gray=new Float32Array(W*H);
  for(let i=0,j=0;i<gray.length;i++,j+=4){
    mask[i]=img.data[j+3]>=128?1:0;
    const v=luma(img.data[j],img.data[j+1],img.data[j+2]);gray[i]=invert?255-v:v;
  }
  const stats=smartStats(gray,mask), profile=SMART_MATERIALS[material]||SMART_MATERIALS.mdf;
  const originalCoverage=1-stats.mean/255;
  const base={stats,originalCoverage,material,algo:'jarvis',gamma:1,stretch:0,localAmount:0,localSigma:0,
    coverage:originalCoverage,candidateCount:0,label:'Preserve original'};
  // Flat artwork, text, line drawings and empty crops should never get
  // automatic density compensation intended for photographic subjects.
  if(!stats.count||stats.occupied<12||stats.extremes>.94||stats.high-stats.low<18)
    return {...base,lut:smartToneLut(stats,0,1,invert),preserved:true};
  const target=smartTargetCoverage(stats,material,profile);
  const contrast=profile.stretch*clamp01((stats.high-stats.low-20)/80);
  const sampleScale=Math.min(W/Math.max(1,widthMm*dpi/25.4),H/Math.max(1,heightMm*dpi/25.4));
  const sigma=Math.max(.5,Math.min(48,.8*dpi/25.4));
  const adaptiveGamma=smartGamma(stats,contrast,target,profile.maxGamma);
  const referenceLut=smartToneLut(stats,contrast,adaptiveGamma,false);
  const reference=Float32Array.from(gray,v=>referenceLut[Math.round(v)]);
  smartLocalContrast(reference,mask,W,H,sigma*sampleScale,profile.detail*.65);
  const recipes=[
    {label:'Natural',stretch:contrast*.35,localAmount:0},
    {label:'Tonal recovery',stretch:contrast,localAmount:0},
    {label:'Balanced detail',stretch:contrast,localAmount:profile.detail*.65},
    {label:'Shadow & texture recovery',stretch:contrast,localAmount:profile.detail},
    {label:'Gentle texture',stretch:contrast*.6,localAmount:profile.detail*.40}
  ];
  let best=null, count=0;
  for(const recipe of recipes){
    const gamma=smartGamma(stats,recipe.stretch,target,profile.maxGamma);
    const lut=smartToneLut(stats,recipe.stretch,gamma,false);
    const tonal=Float32Array.from(gray,v=>lut[Math.round(v)]);
    smartLocalContrast(tonal,mask,W,H,sigma*sampleScale,recipe.localAmount);
    for(const algo of ['jarvis','stucki']){
      const burn=ditherRows(tonal.slice(),W,H,mask,algo);
      const metrics=smartDotMetrics(burn,tonal,mask,W,H,reference,target);
      count++;
      if(!best||metrics.score<best.score)best={...recipe,...metrics,gamma,algo};
    }
  }
  return {...base,...best,target,candidateCount:count,localSigma:sigma,
    lut:smartToneLut(stats,best.stretch,best.gamma,invert)};
}

function prepareDither(img, settings, pixelScale, fullHeight = img.height){
  const {width: W, height: H} = img;
  const p = img.data;

  const N = W*H;
  let gray = new Float32Array(N);
  const mask = new Uint8Array(N);
  for (let i=0, j=0; i<N; i++, j+=4){
    mask[i] = p[j+3] >= 128 ? 1 : 0;
    gray[i] = luma(p[j],p[j+1],p[j+2]);
  }

  if (settings.smartLut){
    for (let i=0;i<N;i++) gray[i] = settings.smartLut[Math.round(gray[i])];
  }

  if (settings.photoLut){
    for (let i=0;i<N;i++) gray[i] = settings.photoLut[Math.round(gray[i])];
  }

  // brightness / contrast / gamma via LUT
  const c = settings.contrast;
  const f = (259*(c+255))/(255*(259-c));
  const invG = 1/settings.gamma;
  const lut = new Float32Array(256);
  for (let v=0; v<256; v++){
    let o = f*(v-128)+128 + settings.brightness;
    o = Math.min(255, Math.max(0, o));
    o = 255*Math.pow(o/255, invG);
    lut[v] = o;
  }
  for (let i=0;i<N;i++) gray[i] = lut[Math.min(255, Math.max(0, Math.round(gray[i])))];

  if (settings.smartLocal?.amount > 0) smartLocalContrast(gray,mask,W,H,settings.smartLocal.sigma*pixelScale,settings.smartLocal.amount);

  // Conservative, thresholded detail recovery avoids amplifying fine noise.
  if (settings.photoDetail?.amount > 0){
    const blur = maskedGaussian(gray,mask,W,H,settings.photoDetail.sigma*pixelScale);
    for (let i=0;i<N;i++) {
      if (!mask[i]) continue;
      const delta = gray[i]-blur[i];
      const detail = Math.sign(delta)*Math.max(0,Math.abs(delta)-3);
      gray[i] = Math.min(255,Math.max(0,gray[i]+detail*settings.photoDetail.amount));
    }
  }

  // unsharp mask
  if (settings.usRadius > 0 && settings.usAmount > 0){
    const sigma = settings.usRadius*pixelScale/2;
    const blur = gaussianBlur(gray, W, H, sigma);
    const amt = settings.usAmount/100;
    for (let i=0;i<N;i++){
      const v = gray[i] + (gray[i]-blur[i])*amt;
      gray[i] = Math.min(255, Math.max(0, v));
    }
  }

  // sketch pre-process (colour-dodge pencil effect)
  if (settings.algo === 'sketch'){
    const inv = new Float32Array(N);
    for (let i=0;i<N;i++) inv[i] = 255-gray[i];
    const bl = gaussianBlur(inv, W, H, Math.max(2, Math.min(W,fullHeight)*0.008));
    for (let i=0;i<N;i++){
      const den = 255-bl[i];
      const dodge = den <= 0 ? 255 : Math.min(255, gray[i]*255/den);
      gray[i] = dodge*0.88 + gray[i]*0.12;
    }
  }

  // invert
  if (settings.invert)
    for (let i=0;i<N;i++) gray[i] = 255-gray[i];

  return {gray,mask};
}

function ditherRows(gray, W, H, mask, algo, rows = H, rowOffset = 0){
  if (algo === 'bayer' || algo === 'halftone'){
    return orderedDither(gray,W,rows,mask,algo === 'bayer' ? BAYER8 : DOT8,rowOffset);
  }
  if (algo === 'threshold') return thresholdDither(gray.subarray(0,W*rows),W,rows,mask);
  const kernel = KERNELS[algo === 'sketch' ? 'jarvis' : algo];
  return errorDiffuse(gray,W,H,mask,kernel,rows,rowOffset);
}

function ditherPixels(img,settings,pixelScale){
  const {width: W,height: H} = img;
  const {gray,mask} = prepareDither(img,settings,pixelScale);
  return {burn: ditherRows(gray,W,H,mask,settings.algo),mask,W,H};
}
