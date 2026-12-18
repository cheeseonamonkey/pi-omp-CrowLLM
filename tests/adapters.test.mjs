import test from 'node:test';
import assert from 'node:assert/strict';
import {A,B,row,roster,price,metadata,model,build,target} from './support.mjs';
const hosts=[['pi','CROWLLM_PI','src/adapters/pi.ts'],['omp','CROWLLM_OMP','src/adapters/omp.ts']];
for(const [host,env,path] of hosts){
 const adapter=()=>target(env,path);
 test(`${host}: projection preserves wire id, provider, limits and actual pricing`,async()=>{const {projectModel}=await adapter();const p=projectModel(model(await build()));assert.equal(p.id,A);assert.equal(p.provider,'crowllm');assert.equal(p.contextWindow,32768);assert.equal(p.maxTokens,4096);assert.equal(p.cost.input,1);assert.equal(p.cost.output,4);});
 test(`${host}: missing pricing and limits project with host-safe defaults`,async()=>{
  const {projectModel}=await adapter();const m=model(await build({pricing:[],crowMetadata:[]}));
  const p=projectModel(m);
  assert.equal(p.id,A);assert.equal(p.contextWindow,128000);assert.equal(p.maxTokens,16384);
  assert.deepEqual(p.cost,{input:0,output:0,cacheRead:0,cacheWrite:0});
 });
 test(`${host}: non-chat protocol model does not project`,async()=>{
  const {projectModel}=await adapter();const m=model(await build({roster:roster(row(A,{supported_endpoint_types:['anthropic']}))}));assert.equal(projectModel(m),null);
 });
 test(`${host}: explicit modality and reasoning metadata projected faithfully`,async()=>{const {projectModel}=await adapter();const p=projectModel(model(await build({crowMetadata:[metadata(A,{vision:true,reasoning:true})]})));assert.ok(p.input.includes('image'));assert.equal(p.reasoning,true);});
 test(`${host}: registration exposes native discovery callback exactly once`,async()=>{const {registerCrowLLM}=await adapter();let published;const registrations=[];const hostPort={registerProvider:(id,config)=>{registrations.push(id);published=config;},unregisterProvider:()=>{},on:()=>{},registerCommand:()=>{}};const catalog=await build();const controller=await registerCrowLLM(hostPort,{refresh:async()=>catalog,snapshot:()=>catalog,close:async()=>{}});assert.deepEqual(registrations,['crowllm']);const refresh=host==='pi'?published.refreshModels:published.fetchDynamicModels;assert.equal(typeof refresh,'function');await controller.close();});
}
for(const [host,env,path] of hosts){
 test(`${host}: projected model is detached from canonical pricing and capabilities`,async()=>{const {projectModel}=await target(env,path);const m=model(await build());const p=projectModel(m);p.cost.input=999;p.input.push('image');assert.equal(m.pricing.input,1);assert.equal(m.vision,false);});
 test(`${host}: free and paid siblings retain exact IDs`,async()=>{const {projectModel}=await target(env,path);const ids=[A,`${A}:free`];const c=await build({roster:roster(...ids.map(id=>row(id))),pricing:ids.map((id,i)=>price(id,{input:i,output:i})),crowMetadata:ids.map(id=>metadata(id))});assert.deepEqual(c.models.map(m=>projectModel(m).id).sort(),ids.sort());});
 test(`${host}: unregister own provider on close, idempotently`,async()=>{const {registerCrowLLM}=await target(env,path);const removed=[];const hostPort={registerProvider:()=>{},unregisterProvider:id=>removed.push(id),on:()=>{},registerCommand:()=>{}};const c=await build();const controller=await registerCrowLLM(hostPort,{refresh:async()=>c,snapshot:()=>c,close:async()=>{}});await controller.close();await controller.close();assert.deepEqual(removed,['crowllm']);});
}
