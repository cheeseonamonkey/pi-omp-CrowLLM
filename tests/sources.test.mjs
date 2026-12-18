import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCrowLLM, normalizeBenchmarks, createBenchmarkSource } from '../src/core/index.ts';
import { build } from './support.mjs';

const row={model_name:'vendor/model-v1',quota_type:0,model_ratio:0.225,completion_ratio:6.644444444444,
  cache_ratio:0.066666666667,create_cache_ratio:1.25,enable_groups:['pro']};
const raw={success:true,group_ratio:{pro:1},data:[row],official_pricing:{'vendor/model-v1':{facts:{context:262144,output:65536,tool_call:true}}}};
const status={success:true,data:{quota_display_type:'USD',quota_per_unit:500000}};
test('CrowLLM public ratios reproduce advertised rates, not upstream price',()=>{
 const c=normalizeCrowLLM(raw,status); const p=c.pricing[0];
 assert.equal(p.input,0.45); assert.ok(Math.abs(p.output-2.99)<1e-9);
 assert.ok(Math.abs(p.cacheRead-0.03)<1e-9); assert.equal(p.cacheWrite,0.5625);
 assert.equal(c.metadata[0].contextWindow,262144);
});
test('fixed request billing and ambiguous groups are not token prices',()=>{
 assert.deepEqual(normalizeCrowLLM({...raw,data:[{...row,quota_type:1}]},status).pricing,[]);
 assert.deepEqual(normalizeCrowLLM({...raw,data:[{...row,enable_groups:['pro','free']}],group_ratio:{pro:1,free:0}},status).pricing,[]);
 assert.equal(normalizeCrowLLM(raw,status,'pro').pricing.length,1);
 assert.deepEqual(normalizeCrowLLM(raw,status,'free').pricing,[]);
});
test('invalid or non-USD quota scale fails',()=>assert.throws(()=>normalizeCrowLLM(raw,{success:true,data:{quota_display_type:'CNY',quota_per_unit:500000}})));
const aa={intelligence_index_version:5,data:[{slug:'model-v1',evaluations:{artificial_analysis_intelligence_index:0}}]};
test('benchmarks retain explicit zero/version and do not infer aliases',async()=>{
 assert.deepEqual(normalizeBenchmarks(aa).map(m=>m.id),['model-v1']);
 const c=await build({benchmarks:normalizeBenchmarks(aa,{'vendor/model-v1':'model-v1'})});
 assert.deepEqual(c.models[0].benchmarks,[{source:'artificial-analysis',metric:'intelligence',value:0,version:'v5',scale:'index'}]);
});
test('AA paginates, uses only its own key, and refuses redirects',async()=>{
 let calls=0; const source=createBenchmarkSource('aa-fixture',{},async(url,opts)=>{
  calls++;assert.equal(opts.headers['x-api-key'],'aa-fixture');assert.equal(opts.headers.authorization,undefined);
  assert.equal(opts.redirect,'error');assert.ok(url.endsWith('page='+calls));
  return Response.json({...aa,pagination:{has_more:calls===1},data:[{...aa.data[0],slug:'model-'+calls}]});
 });
 assert.equal((await source(new AbortController().signal)).length,2);
});

test('omitted cache multipliers use new-api billing defaults; zero stays zero',()=>{
 const {cache_ratio,create_cache_ratio,...bare}=row;
 const paid=normalizeCrowLLM({...raw,data:[bare]},status).pricing[0];
 assert.ok(Math.abs(paid.cacheRead-0.45)<1e-9);assert.ok(Math.abs(paid.cacheWrite-0.5625)<1e-9);
 const free=normalizeCrowLLM({...raw,data:[{...bare,model_ratio:0}]},status).pricing[0];
 assert.equal(free.cacheRead,0);assert.equal(free.cacheWrite,0);
 const malformed=normalizeCrowLLM({...raw,data:[{...bare,cache_ratio:-1}]},status).pricing[0];
 assert.equal(malformed.cacheRead,null);assert.ok(Math.abs(malformed.cacheWrite-0.5625)<1e-9);
});
test('variant metadata resolves to case-insensitive base official facts',()=>{
 const facts={'Model-V1':{facts:{context:262144,output:65536,tool_call:true}}};
 const rows=[{...row,model_name:'model-v1:free'},{...row,model_name:'model-v1-thinking'}];
 const n=normalizeCrowLLM({...raw,data:rows,official_pricing:facts},status);
 for(const id of ['model-v1:free','model-v1-thinking']){
  const m=n.metadata.find(x=>x.id===id);
  assert.equal(m.contextWindow,262144);assert.equal(m.maxOutput,65536);assert.equal(m.tools,true);
 }
});
test('thinking variant without its own row inherits base rate, but :free never does',()=>{
 const baseOnly={...raw,data:[row]};
 const inherited=normalizeCrowLLM(baseOnly,status,undefined,['vendor/model-v1','vendor/model-v1-thinking']);
 const think=inherited.pricing.find(p=>p.id==='vendor/model-v1-thinking');
 const base=inherited.pricing.find(p=>p.id==='vendor/model-v1');
 assert.deepEqual({...think,id:base.id},base);
 const free=normalizeCrowLLM({...raw,data:[row]},status,undefined,['vendor/model-v1:free']);
 assert.equal(free.pricing.some(p=>p.id==='vendor/model-v1:free'),false);
});
test('thinking variant with its own row keeps its advertised ratio',()=>{
 const rows=[row,{...row,model_name:'vendor/model-v1-thinking',model_ratio:0.5}];
 const n=normalizeCrowLLM({...raw,data:rows},status,undefined,['vendor/model-v1-thinking']);
 assert.ok(Math.abs(n.pricing.find(p=>p.id==='vendor/model-v1-thinking').input-1)<1e-9);
});

test('additional headline benchmark scores remain independent of the intelligence index',()=>{
 const data=[{slug:'m',evaluations:{artificial_analysis_intelligence_index:40,
   artificial_analysis_coding_index:50,artificial_analysis_agentic_index:null}}];
 const b=normalizeBenchmarks({...aa,data})[0].benchmarks;
 assert.deepEqual(b.map(x=>[x.metric,x.value]),[['intelligence',40],['coding',50]]);
 assert.equal(b[1].version,undefined);
});
