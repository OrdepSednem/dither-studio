const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({});
vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../js/bgremove.js'),'utf8'),ctx);
const tensor=rgba=>ctx.bgInputTensor(rgba,2);
test('RGB tensor uses CHW order and training normalization',()=>{
  const values=tensor(Uint8Array.from([255,0,0,255,0,255,0,255,0,0,255,255,0,0,0,255]));
  assert.equal(values.length,12);
  assert.ok(Math.abs(values[0]-(1-.485)/.229)<1e-6);
  assert.ok(Math.abs(values[5]-(1-.456)/.224)<1e-6);
  assert.ok(Math.abs(values[10]-(1-.406)/.225)<1e-6);
  assert.ok(values.every(Number.isFinite));
  assert.throws(()=>tensor(new Uint8Array(2)),/dimensions/);
  assert.ok(tensor(new Uint8Array(16)).every(Number.isFinite));
});
test('AI output scales a soft mask and rejects broken or empty predictions',()=>{
  assert.deepEqual(Array.from(ctx.bgNormalizeMask([.1,.3,.5,.9],2)),[0,64,128,255]);
  assert.throws(()=>ctx.bgNormalizeMask([.5,.5,.5,.5],2),/subject/);
  assert.throws(()=>ctx.bgNormalizeMask([0,NaN,0,1],2),/Invalid/);
  assert.throws(()=>ctx.bgNormalizeMask([1],2),/dimensions/);
});
