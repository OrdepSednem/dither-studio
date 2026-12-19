const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname,'../js/engine.js'),'utf8'),ctx);
const run = expr => vm.runInContext(expr,ctx);

test('disabled and zero-strength enhancement preserve the original tone LUT exactly',()=>{
  assert.equal(run(`[false,true].every(autoEnhance => {
    const lut = photoToneLut({autoEnhance,autoStrength:0},{low:30,high:200},'birch');
    return lut.every((v,i)=>Math.abs(v-i)<0.00001);
  })`),true);
});
test('histogram excludes transparent pixels and rejects extreme outliers',()=>{
  assert.equal(run(`(() => {
    const values = [0,...Array(199).fill(60),...Array(199).fill(190),255];
    const data = Uint8ClampedArray.from([...values.flatMap(v=>[v,v,v,255]),0,0,0,0,255,255,255,0]);
    const stats = photoHistogram({data});
    return stats.low===60 && stats.high===190 && stats.count===400;
  })()`),true);
});
test('material profiles differ, retain endpoints, preserve polarity, and brighten wood midtones',()=>{
  assert.equal(run(`(() => {
    const s = {autoEnhance:true,autoStrength:100};
    const a=photoToneLut(s,null,'birch'), b=photoToneLut(s,null,'mdf');
    const neg=photoToneLut({...s,invert:true},null,'birch');
    return a[0]===0 && a[255]===255 && a[128]>b[128] && b[128]>128 && Math.abs(neg[127]+a[128]-255)<.001;
  })()`),true);
});
test('manual tone controls are independent of auto mode and preserve endpoints',()=>{
  assert.equal(run(`(() => {
    const a=photoToneLut({shadows:100},null,'birch'), b=photoToneLut({highlights:-100},null,'birch');
    return a[64]>64 && a[192]===192 && b[192]<192 && b[64]===64 && a[0]===0 && b[255]===255;
  })()`),true);
});
test('flat histograms do not cause clipping or division by zero',()=>{
  assert.equal(run(`(() => {
    const a=photoToneLut({autoEnhance:true,autoStrength:100},{low:100,high:100},'birch');
    return a.every(Number.isFinite) && a[100]>100 && a[100]<150;
  })()`),true);
});
test('masked smoothing does not introduce edges from invisible black pixels',()=>{
  assert.equal(run(`(() => {
    const gray=Float32Array.from([0,100,100,100,0]);
    const mask=Uint8Array.from([0,1,1,1,0]);
    const blur=maskedGaussian(gray,mask,5,1,2);
    return [1,2,3].every(i=>Math.abs(blur[i]-100)<.001);
  })()`),true);
});
test('normalization and detail do not engrave transparent pixels',()=>{
  assert.equal(run(`(() => {
    const data = Uint8ClampedArray.from([0,0,0,0,120,120,120,255,0,0,0,0]);
    const settings = {brightness:0,contrast:0,gamma:1,algo:'jarvis',photoLut:photoToneLut({autoEnhance:true},null,'birch'),photoDetail:{sigma:1.2,amount:.5}};
    const r=ditherPixels({width:3,height:1,data},settings,1);
    return r.burn[0]===0&&r.burn[2]===0;
  })()`),true);
});
test('full-image and banded dithering agree with shared global tone LUT and proper halo',()=>{
  assert.equal(run(`(() => {
    const W=60,H=90, data=new Uint8ClampedArray(W*H*4);
    for(let y=0;y<H;y++)for(let x=0;x<W;x++){
      const i=(y*W+x)*4,v=Math.round(40+150*(x+y)/(W+H)+12*Math.sin(x/4));
      data[i]=data[i+1]=data[i+2]=v;data[i+3]=x>10&&x<18?0:255;
    }
    const image={width:W,height:H,data}, settings={brightness:0,contrast:0,gamma:1,algo:'jarvis',autoEnhance:true,autoStrength:70};
    settings.photoLut=photoToneLut(settings,photoHistogram(image),'birch');settings.photoDetail=photoDetail(settings,'birch');
    const full=ditherPixels(image,settings,1).burn;
    const halo=boxesForGauss(settings.photoDetail.sigma,3).reduce((a,b)=>a+(b-1)/2,0);
    let carry=null;
    for(let y=0;y<H;y+=13){
      const rows=Math.min(13,H-y),start=Math.max(0,y-halo),end=Math.min(H,y+rows+2+halo);
      const {gray,mask}=prepareDither({width:W,height:end-start,data:data.slice(start*W*4,end*W*4)},settings,1,H);
      const offset=(y-start)*W, last=offset+Math.min(rows+2,H-y)*W;
      const samples=gray.subarray(offset,last), opacity=mask.subarray(offset,last);
      if(carry)samples.set(carry);
      const burn=ditherRows(samples,W,samples.length/W,opacity,settings.algo,rows,y);
      carry=samples.slice(rows*W);
      if(!burn.every((v,i)=>v===full[y*W+i]))return false;
    }
    return true;
  })()`),true);
});
