const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {createCanvas,loadImage} = require('@napi-rs/canvas');
const ctx = vm.createContext({document:{createElement:()=>createCanvas(1,1)},setTimeout,CompressionStream,ReadableStream,Blob,DOMException,AbortController});
for (const name of ['engine','scene','export','native']) vm.runInContext(fs.readFileSync('js/'+name+'.js','utf8'),ctx);
(async()=>{
  const result = await vm.runInContext(`(async()=>{
    const job={dpi:254,material:'birch',boardOn:true,boardW:6.4,boardH:4.8,exportAlpha:true};
    const bitmap=nativeBitmap({x:0,y:0,w:6.4,h:4.8},254);
    for(let y=8;y<32;y++)for(let x=8;x<32;x++)bitmap.bits[y*bitmap.stride+(x>>3)]|=128>>(x&7);
    const {blob,filename}=await renderDownload([],job,254,false,{bitmap,whiteJpg:true});
    const abort=new AbortController();abort.abort();
    let cancelled=false;try{await encodeWhiteJpeg(bitmap,{signal:abort.signal})}catch(e){cancelled=e.name==='AbortError'}
    return {jpg:new Uint8Array(await blob.arrayBuffer()),type:blob.type,filename,cancelled};
  })()`,ctx);
  assert.equal(result.type,'image/jpeg');
  assert.equal(result.filename,'engraving_white_6.4x4.8mm_254dpi.jpg');
  assert.ok(result.cancelled);
  const bytes=Buffer.from(result.jpg);
  assert.equal(bytes.readUInt16BE(0),0xffd8);
  const jfif=bytes.indexOf(Buffer.from('JFIF\0'));
  assert.ok(jfif>0);
  assert.equal(bytes[jfif+7],1);
  assert.equal(bytes.readUInt16BE(jfif+8),254);
  assert.equal(bytes.readUInt16BE(jfif+10),254);
  const im=await loadImage(bytes);
  assert.equal(im.width,64); assert.equal(im.height,48);
  const c=createCanvas(im.width,im.height), paint=c.getContext('2d');paint.drawImage(im,0,0);
  const white=paint.getImageData(55,40,1,1).data, black=paint.getImageData(16,16,1,1).data;
  assert.ok(white.slice(0,3).every(v=>v>=250)&&white[3]===255);
  assert.ok(black.slice(0,3).every(v=>v<=5)&&black[3]===255);
  console.log('PASS: white JPG, opaque background, black engraving, native dimensions, embedded DPI, filename, cancellation');
})().catch(error=>{console.error(error);process.exit(1)});
