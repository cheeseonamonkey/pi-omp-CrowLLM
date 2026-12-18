import test from 'node:test';
import assert from 'node:assert/strict';
import { A,B,FREE,row,roster,price,rate,metadata,input,model,selected,build,core,target } from './support.mjs';

test('fresh roster is authoritative; extra metadata never resurrects removed models', async () => {
  const c = await build({roster: roster(row(B)), pricing:[price(A),price(B)], crowMetadata:[metadata(A),metadata(B)], openrouter:[metadata(A)], cached:[metadata(A)]});
  assert.deepEqual(c.models.map(m=>m.id),[B]); assert.deepEqual(selected(c),[B]);
});
test('empty successful roster means no models', async()=>assert.deepEqual((await build({roster:roster()})).models,[]));
for (const bad of [null,{}, {success:false,data:[]},{data:null},{data:[{}]}, {data:[row(),{id:2}]}]) {
  test(`invalid roster cannot masquerade as authoritative: ${JSON.stringify(bad)}`,async()=>{const {buildCatalog}=await core();await assert.rejects(async()=>buildCatalog(input({roster:bad})));});
}
test('exact wire IDs, namespaces, case, free variants preserved',async()=>{
  const ids=[A,FREE,'Vendor/Model-v1','other/model-v1'];
  const c=await build({roster:roster(...ids.map(id=>row(id))),pricing:ids.map(id=>price(id)),crowMetadata:ids.map(id=>metadata(id))});
  assert.deepEqual(selected(c),ids.sort());
});
test('identical duplicate rows collapse',async()=>assert.equal((await build({roster:roster(row(),row())})).models.length,1));
test('conflicting duplicate identity fails authoritative refresh',async()=>{const {buildCatalog}=await core();await assert.rejects(async()=>buildCatalog(input({roster:roster(row(),row(A,{owned_by:'different'}))})));});
test('missing CrowLLM price remains unknown even with OpenRouter zero price',async()=>{
 const c=await build({pricing:[],openrouter:[metadata(A,{pricing:rate(0,0)})]}); assert.equal(model(c).pricing,null);assert.deepEqual(selected(c),[A]);
});
test('actual zero prices are valid and selectable',async()=>{const c=await build({pricing:[price(A,{input:0,output:0})]});assert.equal(model(c).pricing.input,0);assert.deepEqual(selected(c),[A]);});
test('free suffix cannot override actual charge',async()=>{const c=await build({roster:roster(row(FREE)),pricing:[price(FREE,{input:0.1,output:0.25})],crowMetadata:[metadata(FREE)]});assert.equal(model(c,FREE).pricing.input,0.1);assert.equal(model(c,FREE).pricing.output,0.25);});
for (const bad of [-1,NaN,Infinity,'1',null,undefined]) {
 test(`invalid input price ${String(bad)} stays unknown but still selects`,async()=>{const c=await build({pricing:[price(A,{input:bad})]});assert.equal(model(c).pricing,null);assert.deepEqual(selected(c),[A]);});
}
test('cache prices unknown vs zero preserved',async()=>{const c=await build({pricing:[price(A,{cacheRead:0,cacheWrite:null})]});assert.equal(model(c).pricing.cacheRead,0);assert.equal(model(c).pricing.cacheWrite,null);});
test('fractional prices survive normalization without rounding',async()=>{const c=await build({pricing:[price(A,{input:0.000012345,output:0.003456789})]});assert.equal(model(c).pricing.input,0.000012345);assert.equal(model(c).pricing.output,0.003456789);});
test('foreign-currency or per-token rate is not silently treated as USD per million',async()=>{for(const extra of [{currency:'EUR'},{unit:'token'}]){const c=await build({pricing:[price(A,extra)]});assert.equal(model(c).pricing,null);assert.deepEqual(selected(c),[A]);}});
test('explicit false overrides external true, field-level fallback retains other fields',async()=>{
 const c=await build({crowMetadata:[{id:A,tools:false,contextWindow:16384}],openrouter:[metadata(A,{tools:true,description:'desc'})],modelsDev:[metadata(A,{description:'other'})]});
 const m=model(c);assert.equal(m.tools,false);assert.equal(m.contextWindow,16384);assert.equal(m.maxOutput,4096);assert.equal(m.description,'desc');assert.equal(m.provenance.tools,'crowllm');assert.equal(m.provenance.maxOutput,'openrouter');
});
test('missing optional source data does not affect valid model',async()=>assert.deepEqual(selected(await build({openrouter:[],modelsDev:[],cached:[]})),[A]));
test('invalid optional metadata falls through to next source',async()=>{const c=await build({crowMetadata:[{id:A,contextWindow:-1}],openrouter:[metadata(A,{contextWindow:0})],modelsDev:[metadata(A,{contextWindow:8192,maxOutput:2048})]});assert.equal(model(c).contextWindow,8192);assert.equal(model(c).maxOutput,2048);});
test('no context limit stays null in canonical record but remains selectable',async()=>{const c=await build({crowMetadata:[]});assert.equal(model(c).contextWindow,null);assert.deepEqual(selected(c),[A]);});
test('output limit exceeding context is recorded conservatively by host projection',async()=>{
 const c=await build({crowMetadata:[metadata(A,{contextWindow:1024,maxOutput:2048})]});
 assert.equal(model(c).maxOutput,2048);assert.deepEqual(selected(c),[A]);
 const {projectModel}=await target('CROWLLM_PI','src/adapters/pi.ts');
 assert.deepEqual({contextWindow:projectModel(model(c)).contextWindow,maxTokens:projectModel(model(c)).maxTokens},{contextWindow:1024,maxTokens:1024});
});
test('unrelated vendor or revision never donates metadata',async()=>{const c=await build({crowMetadata:[],openrouter:[metadata('other/model-v1'),metadata(B)]});assert.equal(model(c).contextWindow,null);});
test('verified explicit alias can enrich, but outgoing ID stays exact',async()=>{const c=await build({crowMetadata:[],openrouter:[metadata('upstream/exact')],aliases:[{id:A,upstreamId:'upstream/exact',verified:true}]});assert.equal(model(c).id,A);assert.equal(model(c).contextWindow,32768);});
test('ambiguous aliases do not enrich',async()=>{const c=await build({crowMetadata:[],openrouter:[metadata('upstream/one'),metadata('upstream/two')],aliases:[{id:A,upstreamId:'upstream/one',verified:true},{id:A,upstreamId:'upstream/two',verified:true}]});assert.equal(model(c).contextWindow,null);});
test('benchmark value zero and its scale/version survive',async()=>{const benchmarks=[{source:'artificial-analysis',metric:'intelligence',value:0,version:'v3',scale:'index'}];const c=await build({openrouter:[metadata(A,{benchmarks})]});assert.deepEqual(model(c).benchmarks,benchmarks);});
test('unknown benchmark never rendered as zero',async()=>assert.deepEqual(model(await build()).benchmarks,[]));
test('unknown future fields tolerated',async()=>assert.deepEqual(selected(await build({roster:{...roster(row(A,{new_field:{x:true}})),future:[]}})),[A]));
test('unsupported endpoint never treated as OpenAI chat',async()=>assert.deepEqual(selected(await build({roster:roster(row(A,{supported_endpoint_types:['unrecognized-future-protocol']}))})),[]));
test('input objects remain unchanged and snapshots independent',async()=>{const data=input();const before=structuredClone(data);const {buildCatalog}=await core();const c=await buildCatalog(data);assert.deepEqual(data,before);data.pricing[0].input=999;assert.equal(model(c).pricing.input,1);});
test('roster permutation does not change selected set or model fields',async()=>{const ids=[A,B,FREE];const cfg={pricing:ids.map(id=>price(id)),crowMetadata:ids.map(id=>metadata(id))};const x=await build({...cfg,roster:roster(...ids.map(id=>row(id)))});const y=await build({...cfg,roster:roster(...[...ids].reverse().map(id=>row(id)))});assert.deepEqual(selected(x),selected(y));for(const id of ids)assert.deepEqual(model(x,id),model(y,id));});
