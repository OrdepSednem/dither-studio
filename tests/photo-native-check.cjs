const assert=require('node:assert/strict'), fs=require('fs'), vm=require('vm');
const {createCanvas}=require('@napi-rs/canvas');
const ctx=vm.createContext({document:{createElement:()=>createCanvas(1,1)},setTimeout,CompressionStream,ReadableStream,Blob,DOMException,console});
for(const f of ['engine','scene','export','native'])vm.runInContext(fs.readFileSync('js/'+f+'.js','utf8'),ctx);
(async()=>{
 const result=await vm.runInContext(`(async()=>{
  const image=canvas(1000,700), c=image.getContext('2d');
  const g=c.createLinearGradient(0,0,1000,700); g.addColorStop(0,'#383838');g.addColorStop(1,'#c7c7c7');
  c.fillStyle=g;c.fillRect(0,0,1000,700);
  c.fillStyle='#777';c.fillRect(15,100,300,120);c.clearRect(150,0,50,700);
  const layer={type:'image',image,w:100,h:70,x:50,y:35,rotation:0,algo:'jarvis',brightness:0,contrast:0,gamma:1,usRadius:0,usAmount:0,autoEnhance:false,autoStrength:70,shadows:0,midtones:0,highlights:0};
  const job={dpi:254,material:'mdf',boardOn:false};
  const base=await renderNative([layer],job);
  layer.autoEnhance=true;const mdf=await renderNative([layer],job);job.material='birch';const birch=await renderNative([layer],job);
  const scan=layerScan(layer,birch.surface,job.dpi,job.material);
  const full=canvas(scan.width,scan.height), f=full.getContext('2d');
  f.imageSmoothingQuality='high';f.setTransform(scan.scale,0,0,scan.scale,-scan.region.x*scan.scale,-scan.region.y*scan.scale);drawSource(f,layer);
  const {burn}=ditherPixels(f.getImageData(0,0,full.width,full.height),scan.settings,1);
  let diff=0;for(let y=0;y<birch.height;y++)for(let x=0;x<birch.width;x++)if(burn[y*full.width+x]!==nativeDot(birch,x,y))diff++;
  layer.autoStrength=0;const zero=await renderNative([layer],job);
  const png=new Uint8Array(await (await encodeNativePng(birch,false)).arrayBuffer());
  return {diff,rows:scan.rows,height:scan.height,base:base.bits,mdf:mdf.bits,birch:birch.bits,zero:zero.bits,png};
 })()`,ctx);
 assert.equal(result.diff,0); assert.ok(result.rows<result.height);assert.notDeepEqual(result.base,result.mdf);assert.notDeepEqual(result.mdf,result.birch);assert.deepEqual(result.base,result.zero);
 assert.equal(result.png[24],1);assert.equal(result.png[25],0);assert.ok(Buffer.from(result.png).includes(Buffer.from('pHYs')));
 console.log('PASS: native multi-band parity, material profiles, zero-strength exact parity and one-bit PNG with DPI',result.rows,result.height);
})().catch(e=>{console.error(e);process.exit(1)});
