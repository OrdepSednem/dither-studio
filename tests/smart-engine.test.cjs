const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const context=vm.createContext({});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/engine.js'),'utf8'),context);
const run=code=>vm.runInContext(code,context);
const synthetic=`function synthetic(kind){
  const W=48,H=48,data=new Uint8ClampedArray(W*H*4);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    const i=(y*W+x)*4;
    let v=kind==='dark'?5+Math.round(75*(x+y)/(W+H)+12*Math.sin(x/4)):
      kind==='light'?150+Math.round(85*(x+y)/(W+H)):
      kind==='binary'?((x<24)?0:255):Math.round(255*(x+y)/(W+H));
    data[i]=data[i+1]=data[i+2]=v;data[i+3]=x<3?0:255;
  }
  return {width:W,height:H,data};
}`;
run(synthetic);
test('dark photo is analyzed, ten recipes ranked, dot density reduced',()=>{
  const r=run(`chooseSmartRecipe(synthetic('dark'),{material:'mdf',dpi:254,widthMm:64,heightMm:64})`);
  assert.equal(r.candidateCount,10); assert.ok(r.originalCoverage>.7);
  assert.ok(r.coverage<.65 && r.coverage>.35);assert.ok(r.gamma>1);
});
test('light photo avoids treating it like a dark photo',()=>{
  const a=run(`chooseSmartRecipe(synthetic('light'),{material:'mdf'})`);
  const b=run(`chooseSmartRecipe(synthetic('dark'),{material:'mdf'})`);
  assert.ok(a.originalCoverage<b.originalCoverage);assert.ok(a.coverage<.4);
  assert.notEqual(a.gamma,b.gamma);
});
test('line art and transparent inputs remain unaltered',()=>{
  const r=run(`chooseSmartRecipe(synthetic('binary'),{material:'mdf'})`);
  assert.ok(r.preserved);assert.equal(r.candidateCount,0);
  assert.ok(r.lut.every((v,i)=>Math.abs(v-i)<.00001));
  assert.equal(run(`(()=>{const a=synthetic('dark');a.data.fill(0);return chooseSmartRecipe(a).preserved})()`),true);
});
test('inverted material operates in engraving polarity without double inversion',()=>{
  assert.equal(run(`(()=>{
    const a=synthetic('dark'),b=synthetic('dark');for(let i=0;i<b.data.length;i+=4)for(let k=0;k<3;k++)b.data[i+k]=255-b.data[i+k];
    const x=chooseSmartRecipe(a,{material:'slate'}),y=chooseSmartRecipe(b,{material:'slate',invert:true});
    return Math.abs(x.coverage-y.coverage)<.001 && x.lut.every((v,i)=>Math.abs(v+y.lut[255-i]-255)<.001);
  })()`),true);
});
test('recipe selection is deterministic and physical local radius tracks DPI',()=>{
  assert.equal(run(`(()=>{
    const a=synthetic('dark'), x=chooseSmartRecipe(a,{dpi:254}), y=chooseSmartRecipe(a,{dpi:254}), z=chooseSmartRecipe(a,{dpi:508});
    return x.algo===y.algo&&x.gamma===y.gamma&&x.score===y.score&&z.localSigma===x.localSigma*2;
  })()`),true);
});
test('smart local contrast uses enough halo for seamless band processing',()=>{
  assert.equal(run(`(()=>{
    const W=60,H=90,data=new Uint8ClampedArray(W*H*4);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const i=(y*W+x)*4,v=Math.round(15+95*(x+y)/(W+H)+12*Math.sin(x/4));
      data[i]=data[i+1]=data[i+2]=v;data[i+3]=x>10&&x<18?0:255;
    }
    const image={width:W,height:H,data};
    const settings={brightness:0,contrast:0,gamma:1,algo:'jarvis',smartLocal:{sigma:8,amount:.65}};
    const r=chooseSmartRecipe(image,{material:'mdf',dpi:254,widthMm:6,heightMm:9});
    settings.smartLut=r.lut;
    const full=ditherPixels(image,settings,1).burn;
    const halo=boxesForGauss(8,3).reduce((a,b)=>a+(b-1)/2,0);
    let carry=null;
    for(let y=0;y<H;y+=13){
      const rows=Math.min(13,H-y),start=Math.max(0,y-halo),end=Math.min(H,y+rows+2+halo);
      const {gray,mask}=prepareDither({width:W,height:end-start,data:data.slice(start*W*4,end*W*4)},settings,1,H);
      const offset=(y-start)*W,last=offset+Math.min(rows+2,H-y)*W;
      const samples=gray.subarray(offset,last),opacity=mask.subarray(offset,last);
      if(carry)samples.set(carry);
      const burn=ditherRows(samples,W,samples.length/W,opacity,settings.algo,rows,y);
      carry=samples.slice(rows*W);
      if(!burn.every((v,i)=>v===full[y*W+i]))return false;
    }
    return true;
  })()`),true);
});
test('White MDF adaptive density is lower for dark photos, gradual for midtones and unchanged for other materials',()=>{
  assert.equal(run(`(()=>{
    const p=SMART_MATERIALS.mdfwhite, dark={mean:35},mid={mean:67},bright={mean:120},high={mean:230};
    const a=smartTargetCoverage(dark,'mdfwhite',p),b=smartTargetCoverage(mid,'mdfwhite',p),c=smartTargetCoverage(bright,'mdfwhite',p),d=smartTargetCoverage(high,'mdfwhite',p);
    return a===.35&&a<b&&b<c&&d<=1-high.mean/255&&smartTargetCoverage(dark,'mdf',SMART_MATERIALS.mdf)===.54;
  })()`),true);
});
test('White MDF candidates can reach the lower density target for dark photos',()=>{
  const r=run(`chooseSmartRecipe(synthetic('dark'),{material:'mdfwhite'})`);
  assert.equal(r.candidateCount,10);assert.ok(r.coverage<.45&&r.coverage>.3);
});
