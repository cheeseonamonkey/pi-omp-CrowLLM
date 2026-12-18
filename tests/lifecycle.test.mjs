import test from 'node:test';
import assert from 'node:assert/strict';
import {A,B,FREE,row,roster,price,metadata,model,selected,build,core,ref,deferred,tick} from './support.mjs';

// Source functions stand at the normalized HTTP boundary. Actual HTTP contract tests are a separate layer.
const sources = (overrides={}) => ({roster:async()=>roster(row()),pricing:async()=>[price()],crowMetadata:async()=>[metadata()],openrouter:async()=>[],modelsDev:async()=>[],...overrides});
const discovery=async(overrides={},options={})=>(await core()).createDiscovery({sources:sources(overrides),...options});

test('start mandatory requests concurrently; optional enrichment does not block ready',{timeout:2000},async()=>{
 const r=deferred(),p=deferred(),m=deferred(),o=deferred();const calls=[];
 const d=await discovery({roster:()=>{calls.push('r');return r.promise},pricing:()=>{calls.push('p');return p.promise},crowMetadata:()=>{calls.push('m');return m.promise},openrouter:()=>{calls.push('o');return o.promise}});
 const ready=d.refresh();await tick();assert.deepEqual(new Set(calls),new Set(['r','p','m','o']));
 r.resolve(roster(row()));p.resolve([price()]);m.resolve([metadata()]);
 try{assert.deepEqual(selected(await ready),[A]);}finally{o.resolve([]);await d.close();}
});
test('multiple refresh callers coalesce without extra network calls',async()=>{const gate=deferred();let calls=0;const d=await discovery({roster:()=>{calls++;return gate.promise}});const a=d.refresh(),b=d.refresh();await tick();assert.equal(calls,1);gate.resolve(roster(row()));assert.deepEqual(await a,await b);await d.close();});
test('completed refresh replaces roster, not merges',async()=>{let current=A;const d=await discovery({roster:async()=>roster(row(current)),pricing:async()=>[price(A),price(B)],crowMetadata:async()=>[metadata(A),metadata(B)]});assert.deepEqual(selected(await d.refresh()),[A]);current=B;assert.deepEqual(selected(await d.refresh()),[B]);assert.equal(d.snapshot().models.some(m=>m.id===A),false);await d.close();});
test('roster failure preserves last good identity but revokes verification',async()=>{let fail=false;const d=await discovery({roster:async()=>{if(fail)throw Error('HTTP 503');return roster(row());}});await d.refresh();fail=true;const s=await d.refresh();assert.equal(s.availability,'unverified');assert.equal(model(s).id,A);assert.deepEqual(selected(s),[]);await d.close();});
test('pricing failure never reuses stale price as verified',async()=>{let fail=false;const d=await discovery({pricing:async()=>{if(fail)throw Error('HTTP 403');return [price()];}});await d.refresh();fail=true;const s=await d.refresh();assert.equal(s.availability,'verified');assert.deepEqual(selected(s),[A]);assert.notEqual(model(s).priceStatus,'verified');await d.close();});
test('legitimate empty roster removes all, including cached entries',async()=>{let empty=false;const d=await discovery({roster:async()=>empty?roster():roster(row())});await d.refresh();empty=true;const s=await d.refresh();assert.equal(s.availability,'verified');assert.deepEqual(s.models,[]);await d.close();});
test('optional failures isolated',async()=>{const fail=async()=>{throw Error('offline')};const d=await discovery({openrouter:fail,modelsDev:fail});assert.deepEqual(selected(await d.refresh()),[A]);await d.close();});
test('cancellation propagated and late response cannot publish',async()=>{const gate=deferred();let signal;const d=await discovery({roster:s=>{signal=s;return gate.promise}});const p=d.refresh();await tick();const caught=p.catch(e=>e);await d.close();assert.equal(signal.aborted,true);gate.resolve(roster(row()));await caught;assert.deepEqual(d.snapshot().models,[]);});
test('timeout settles even if underlying source ignores abort', {timeout:1000},async()=>{const d=await discovery({roster:()=>new Promise(()=>{})},{timeoutMs:25});try{const s=await d.refresh();assert.equal(s.availability,'unverified');assert.deepEqual(selected(s),[]);}finally{await d.close();}});
test('fresh enrichment cache avoids network but always refreshes roster and pricing',async()=>{const calls={r:0,p:0,o:0};const d=await discovery({roster:async()=>{calls.r++;return roster(row())},pricing:async()=>{calls.p++;return[price()]},openrouter:async()=>{calls.o++;return[metadata(A)]}},{clock:()=>1000,cache:{openrouter:{fetchedAt:999,rows:[metadata(A)],schemaVersion:1}}});await d.refresh();assert.deepEqual(calls,{r:1,p:1,o:0});await d.close();});

test('restore uses current object not persisted pricing or limits',async()=>{const {reconcile}=await core();const previous=model(await build());const current=await build({pricing:[price(A,{input:0.5})],crowMetadata:[metadata(A,{contextWindow:16384})]});const r=reconcile({reference:ref(),previous,current});assert.equal(r.action,'use');assert.equal(r.model.pricing.input,0.5);assert.equal(r.model.contextWindow,16384);});
test('removed model blocks, without fallback to another paid model',async()=>{const {reconcile}=await core();const current=await build({roster:roster(row(B)),pricing:[price(B)],crowMetadata:[metadata(B)]});const r=reconcile({reference:ref(),previous:model(await build()),current});assert.equal(r.action,'block');assert.equal(r.reason,'removed');assert.equal(r.model,undefined);});
test('other provider is untouched even if same ID',async()=>{const {reconcile}=await core();const r=reconcile({reference:{provider:'other',id:A},current:await build({roster:roster()})});assert.equal(r.action,'ignore');});
test('free-to-paid transition requires explicit confirmation',async()=>{const {reconcile}=await core();const base={roster:roster(row(FREE)),crowMetadata:[metadata(FREE)]};const previous=model(await build({...base,pricing:[price(FREE,{input:0,output:0})]}),FREE);const current=await build({...base,pricing:[price(FREE)]});const r=reconcile({reference:ref(FREE),previous,current});assert.equal(r.action,'confirm');assert.equal(r.reason,'free-to-paid');});
test('paid price increase visible before next request',async()=>{const {reconcile}=await core();const previous=model(await build());const current=await build({pricing:[price(A,{output:5})]});const r=reconcile({reference:ref(),previous,current});assert.equal(r.action,'use');assert.ok(r.notices.includes('price-increased'));});
test('same model and metadata restore silently',async()=>{const {reconcile}=await core();const current=await build();const r=reconcile({reference:ref(),previous:model(current),current});assert.equal(r.action,'use');assert.deepEqual(r.notices,[]);});

test('100 simultaneous callers share one authoritative fetch', {timeout:2000},async()=>{
 const gate=deferred();let count=0;const d=await discovery({roster:()=>{count++;return gate.promise}});try{const all=Array.from({length:100},()=>d.refresh());await tick();assert.equal(count,1);gate.resolve(roster(row()));for(const s of await Promise.all(all))assert.deepEqual(selected(s),[A]);}finally{gate.resolve(roster(row()));await d.close();}
});
test('recovery after failed refresh restores verified model',async()=>{
 let fail=true;const d=await discovery({roster:async()=>{if(fail)throw Error('503');return roster(row())}});try{assert.deepEqual(selected(await d.refresh()),[]);fail=false;assert.deepEqual(selected(await d.refresh()),[A]);}finally{await d.close();}
});
test('late optional result cannot resurrect retired identity', {timeout:2000},async()=>{
 const old=deferred();let id=A,calls=0;const d=await discovery({roster:async()=>roster(row(id)),pricing:async()=>[price(A),price(B)],crowMetadata:async()=>[metadata(A),metadata(B)],openrouter:()=>++calls===1?old.promise:Promise.resolve([metadata(B)])});
 try{await d.refresh();id=B;await d.refresh();old.resolve([metadata(A,{description:'old'})]);await tick();assert.deepEqual(selected(d.snapshot()),[B]);assert.ok(!d.snapshot().models.some(m=>m.id===A));}finally{old.resolve([]);await d.close();}
});
test('optional enrichment arrives after initial discovery without blocking selection', {timeout:2000},async()=>{
 const gate=deferred();const d=await discovery({crowMetadata:async()=>[],openrouter:()=>gate.promise});try{const first=await d.refresh();assert.deepEqual(selected(first),[A]);assert.equal(model(first).contextWindow,null);gate.resolve([metadata(A)]);await tick();assert.equal(model(d.snapshot()).contextWindow,32768);}finally{gate.resolve([]);await d.close();}
});
test('failed roster does not look like confirmed removal during reconcile',async()=>{
 const {reconcile}=await core();const d=await discovery({roster:async()=>{throw Error('offline')}});try{const current=await d.refresh();const r=reconcile({reference:ref(),previous:model(await build()),current});assert.equal(r.action,'block');assert.notEqual(r.reason,'removed');}finally{await d.close();}
});
test('known identity with unknown pricing remains usable, not removed',async()=>{
 const {reconcile}=await core();const r=reconcile({reference:ref(),current:await build({pricing:[]})});assert.equal(r.action,'use');assert.equal(r.model.id,A);assert.notEqual(r.reason,'removed');
});
test('cache-only charge change from zero to nonzero requires confirmation',async()=>{
 const {reconcile}=await core();const previous=model(await build({pricing:[price(A,{input:0,output:0,cacheRead:0,cacheWrite:0})]}));const current=await build({pricing:[price(A,{input:0,output:0,cacheRead:0,cacheWrite:1})]});assert.equal(reconcile({reference:ref(),previous,current}).action,'confirm');
});
test('price increase in one dimension cannot be hidden by decrease in another',async()=>{
 const {reconcile}=await core();const previous=model(await build());const current=await build({pricing:[price(A,{input:2,output:1})]});assert.ok(reconcile({reference:ref(),previous,current}).notices.includes('price-increased'));
});
test('metadata-only update never changes selected identity',async()=>{
 const {reconcile}=await core();const previous=model(await build());const current=await build({openrouter:[metadata(A,{description:'new'})]});const r=reconcile({reference:ref(),previous,current});assert.equal(r.action,'use');assert.equal(r.model.id,A);
});
test('context shrink is explicitly reported for native context handling',async()=>{
 const {reconcile}=await core();const previous=model(await build());const current=await build({crowMetadata:[metadata(A,{contextWindow:8192})]});const r=reconcile({reference:ref(),previous,current});assert.equal(r.action,'use');assert.ok(r.notices.includes('context-shrunk'));
});
