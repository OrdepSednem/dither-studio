const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {createCanvas,loadImage}=require('@napi-rs/canvas');
const ctx=vm.createContext({document:{createElement:()=>createCanvas(1,1)},setTimeout,CompressionStream,ReadableStream,Blob,DOMException,console});
for(const f of ['engine','scene','export','native'])vm.runInContext(fs.readFileSync('js/'+f+'.js','utf8'),ctx);
(async()=>{
 const source=process.argv[2];if(source)ctx.imageInput=await loadImage(source);
 const result=await vm.runInContext(`(async()=>{
  const image=typeof imageInput!=='undefined'?imageInput:canvas(1000,700);
  if(typeof imageInput==='undefined'){
    const c=image.getContext('2d'),g=c.createLinearGradient(0,0,1000,700);
    g.addColorStop(0,'#090909');g.addColorStop(1,'#727272');
    c.fillStyle=g;c.fillRect(0,0,1000,700);c.fillStyle='#444';c.fillRect(15,100,300,120);c.clearRect(150,0,50,700);
  }
  const w=typeof imageInput!=='undefined'?64:100,h=typeof imageInput!=='undefined'?64:70;
  const layer={type:'image',image,w,h,x:w/2,y:h/2,rotation:0,algo:'jarvis',brightness:0,contrast:0,gamma:1,usRadius:0,usAmount:0,autoEnhance:false,smartEnhance:true,autoStrength:70,shadows:0,midtones:0,highlights:0};
  const job={dpi:254,material:'mdf',boardOn:false};
  const recipe=smartRecipeFor(layer,job.material,job.dpi);
  const sameRecipe=smartRecipeFor(layer,job.material,job.dpi)===recipe;
  const bitmap=await renderNative([layer],job),scan=layerScan(layer,bitmap.surface,job.dpi,job.material);
  const c=canvas(scan.width,scan.height),f=c.getContext('2d',{willReadFrequently:true});
  f.imageSmoothingQuality='high';f.setTransform(scan.scale,0,0,scan.scale,-scan.region.x*scan.scale,-scan.region.y*scan.scale);drawSource(f,layer);
  const input=f.getImageData(0,0,c.width,c.height), {burn,mask}=ditherPixels(input,scan.settings,1);
  let diff=0,n=0,dots=0;for(let y=0;y<bitmap.height;y++)for(let x=0;x<bitmap.width;x++){
    const i=y*c.width+x;if(mask[i])n++;dots+=nativeDot(bitmap,x,y);if(burn[i]!==nativeDot(bitmap,x,y))diff++;
  }
  layer.smartEnhance=false;
  const original=await renderNative([layer],job);
  const png=new Uint8Array(await(await encodeNativePng(bitmap,false)).arrayBuffer());
  return {diff,n,coverage:dots/n,recipe:{label:recipe.label,gamma:recipe.gamma,stretch:recipe.stretch,localAmount:recipe.localAmount,algo:recipe.algo,candidateCount:recipe.candidateCount,coverage:recipe.coverage,originalCoverage:recipe.originalCoverage},sameRecipe,rows:scan.rows,height:scan.height,original:original.bits,smart:bitmap.bits,png};
 })()`,ctx);
 assert.equal(result.diff,0);assert.ok(result.sameRecipe);if(!source)assert.ok(result.rows<result.height);assert.notDeepEqual(result.original,result.smart);
 assert.equal(result.recipe.candidateCount,10);assert.ok(result.coverage<result.recipe.originalCoverage);
 assert.equal(result.png[24],1);assert.ok(Buffer.from(result.png).includes(Buffer.from('pHYs')));
 if(process.argv[3])fs.writeFileSync(process.argv[3],Buffer.from(result.png));
 console.log('PASS: cached recipe, native vs full render parity, dot density, original comparison, PNG',JSON.stringify({recipe:result.recipe,actualCoverage:result.coverage,bandRows:result.rows,height:result.height}));
})().catch(err=>{console.error(err);process.exit(1)});
