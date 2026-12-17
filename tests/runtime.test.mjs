import test from 'node:test';
import assert from 'node:assert/strict';
import { install } from '../src/adapters/runtime.ts';
import { A,B,row,roster,price,metadata } from './support.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

async function scenario(host,run,credential='synthetic-key') {
 const cacheDirectory=await mkdtemp(join(tmpdir(),'crow-runtime-'));
 let ids=[A,B],input=0,registrations=0,config,requests=[];
 const events=new Map();
 const api={registerProvider(id,c){assert.equal(id,'crowllm');registrations++;config=c},unregisterProvider(){config=undefined},
  on(name,fn){events.set(name,fn)},registerCommand(){}};
 const transport={
  createStream(){let done;const events=[];const finished=new Promise(r=>done=r);return {push:e=>events.push(e),end:()=>done(),async *[Symbol.asyncIterator](){await finished;yield* events;}}},
  stream(model,context,options){requests.push({model,context,options});return {async *[Symbol.asyncIterator](){yield {type:'done',message:{model:model.id}}}}},
 };
 let owner;
 try{
  owner=await install(host,api,transport,{credential,cacheDirectory,sources:{
   roster:async()=>roster(...ids.map(id=>row(id))),
   pricing:async()=>ids.map(id=>price(id,{input,output:input,cacheRead:0,cacheWrite:0})),
   crowMetadata:async()=>ids.map(id=>metadata(id)),
  }});
  const invoke=async (id,opts={})=>{const m=config.models.find(m=>m.id===id);return Array.fromAsync(config.streamSimple(m,{},opts))};
  await run({get config(){return config},get registrations(){return registrations},requests,events,invoke,remove:()=>ids=[B],charge:()=>input=1});
 }finally{await owner?.close();await rm(cacheDirectory,{recursive:true,force:true})}
}
for(const host of ['pi','omp']){
 test(host+' production entry registers only fresh models, guards exact wire identity',()=>scenario(host,async f=>{
  assert.equal(f.registrations,1);assert.deepEqual(f.config.models.map(m=>m.id),[A,B]);
  assert.equal(f.config.fetchDynamicModels,undefined);
  const result=await f.invoke(A);assert.equal(result[0].type,'done');assert.equal(f.requests.length,1);assert.equal(f.requests[0].model.id,A);
  const stale=f.config.models.find(m=>m.id===A);f.remove();const refused=await Array.fromAsync(f.config.streamSimple(stale,{},{}));
  assert.equal(refused[0].type,'error');assert.equal(f.requests.length,1);assert.deepEqual(f.config.models.map(m=>m.id),[B]);
 }));
 test(host+' production entry refuses free-to-paid change without explicit selection',()=>scenario(host,async f=>{
  f.charge();const refused=await f.invoke(A);assert.equal(refused[0].type,'error');assert.equal(f.requests.length,0);
 }));
}


for(const host of ['pi','omp']){
 test(host+' registers without an environment key; saved login, rotation and logout use native auth',()=>scenario(host,async f=>{
  assert.equal(f.registrations,1);
  assert.equal(f.config.apiKey,host==='pi'?'$CROWLLM_API_KEY':undefined);
  assert.equal((await f.invoke(A))[0].type,'error');
  assert.equal(f.requests.length,0);
  let stored;
  await f.events.get('session_start')({}, {modelRegistry:{getApiKeyForProvider:async()=>stored}});
  stored='saved-key';
  if(host==='omp'){
   assert.equal(await f.config.oauth.login({onPrompt:async prompt=>{
    assert.equal(prompt.secret,true);return stored;
   }}),stored);
  }
  assert.equal((await f.invoke(A))[0].type,'done');
  assert.equal(f.requests.at(-1).options.apiKey,'saved-key');
  stored='rotated-key';
  await f.invoke(A);
  assert.equal(f.requests.at(-1).options.apiKey,'rotated-key');
  stored=undefined;
  assert.equal((await f.invoke(A))[0].type,'error');
  assert.equal(f.requests.length,2);
 },''));
 test(host+' request credential takes precedence over startup environment key',()=>scenario(host,async f=>{
  assert.equal((await f.invoke(A,{apiKey:'request-key'}))[0].type,'done');
  assert.equal(f.requests[0].options.apiKey,'request-key');
 }));
}
test('OMP masked login rejects blank or cancelled input',()=>scenario('omp',async f=>{
 const login=f.config.oauth.login;
 await assert.rejects(login({onPrompt:async()=> '  '}),/cancelled or empty/);
 await assert.rejects(login({onPrompt:async()=> 'fixture-key',signal:AbortSignal.abort()}),/cancelled or empty/);
},''));
