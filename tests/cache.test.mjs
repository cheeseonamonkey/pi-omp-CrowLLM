import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {A,B,metadata,core} from './support.mjs';
// Small proposed persistence seam; see SPEC.md. Pure data, no credentials.
async function withCache(fn){const {createCache}=await core();const dir=await mkdtemp(join(tmpdir(),'crow-cache-'));try{const cache=createCache({directory:dir,clock:()=>1000});await fn(cache,dir,createCache);}finally{await rm(dir,{recursive:true,force:true});}}
const entry=(rows=[metadata(A)],fetchedAt=999,etag='"v1"')=>({schemaVersion:1,rows,fetchedAt,etag});
test('cache cold read is a miss',()=>withCache(async c=>assert.equal(await c.read('openrouter'),null)));
test('cache roundtrip preserves zero, false, etag and timestamp',()=>withCache(async c=>{const e=entry([metadata(A,{vision:false,benchmarks:[{value:0}]})]);await c.write('openrouter',e);assert.deepEqual(await c.read('openrouter'),e);}));
test('cache survives new process instance',()=>withCache(async(c,dir,make)=>{await c.write('openrouter',entry());assert.deepEqual(await make({directory:dir}).read('openrouter'),entry());}));
test('cache sources do not collide',()=>withCache(async c=>{await c.write('openrouter',entry());await c.write('modelsdev',entry([metadata(B)]));assert.deepEqual(await c.read('openrouter'),entry());assert.deepEqual(await c.read('modelsdev'),entry([metadata(B)]));}));
test('cache old writer cannot overwrite newer successful entry',()=>withCache(async c=>{await c.write('openrouter',entry([metadata(B)],1000));await c.write('openrouter',entry([metadata(A)],998));assert.deepEqual((await c.read('openrouter')).rows,[metadata(B)]);}));
test('cache malformed file is a miss and repairable',()=>withCache(async(c,dir)=>{await c.write('openrouter',entry());const files=(await readdir(dir)).filter(f=>f.endsWith('.json'));assert.equal(files.length,1);await writeFile(join(dir,files[0]),'{broken');assert.equal(await c.read('openrouter'),null);await c.write('openrouter',entry());assert.deepEqual(await c.read('openrouter'),entry());}));
test('cache unknown schema does not enter discovery',()=>withCache(async c=>{await assert.rejects(async()=>c.write('openrouter',{...entry(),schemaVersion:999}));assert.equal(await c.read('openrouter'),null);}));
test('cache rejects arbitrary source paths',()=>withCache(async c=>{await assert.rejects(async()=>c.write('../escape',entry()));}));
test('concurrent independent instances retain newest record',()=>withCache(async(c,dir,make)=>{const peers=Array.from({length:12},()=>make({directory:dir}));await Promise.all(peers.map((p,i)=>p.write('openrouter',entry([metadata(`vendor/m${i}`)],900+i))));assert.equal((await c.read('openrouter')).fetchedAt,911);const files=(await readdir(dir)).filter(f=>f.endsWith('.json'));for(const f of files)JSON.parse(await readFile(join(dir,f),'utf8'));}));
test('invalid incoming record cannot replace good cached data',()=>withCache(async c=>{await c.write('openrouter',entry());await assert.rejects(async()=>c.write('openrouter',{...entry(),rows:null,fetchedAt:1000}));assert.deepEqual(await c.read('openrouter'),entry());}));
test('cache file never contains authentication fields',()=>withCache(async(c,dir)=>{await assert.rejects(async()=>c.write('openrouter',{...entry(),credential:'sentinel-secret'}));for(const f of (await readdir(dir)).filter(f=>f.endsWith('.json')))assert.ok(!(await readFile(join(dir,f),'utf8')).includes('sentinel-secret'));}));
