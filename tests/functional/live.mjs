// Manual smoke test; never run from pull requests or with a paid model.
import assert from 'node:assert/strict';
import { normalizeCrowLLM, validateRoster } from '../../src/core/index.ts';

const key=process.env.CROWLLM_API_KEY;
assert.ok(key,'Set the restricted CROWLLM_API_KEY secret');
const base='https://crowllm.com';
const headers={accept:'application/json',authorization:'Bearer '+key};
async function request(path,body){
  const response=await fetch(base+path,{headers:{...headers,...(body?{'content-type':'application/json'}:{})},
    redirect:'error',signal:AbortSignal.timeout(body?120000:15000),
    ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
  if(!response.ok){await response.body?.cancel();throw Error('CrowLLM HTTP '+response.status+' ('+path+')');}
  return response.json();
}
const [roster,pricing,status]=await Promise.all([
  request('/v1/models'),request('/api/pricing'),request('/api/status'),
]);
const ids=new Set(validateRoster(roster).filter(m=>m.supported_endpoint_types?.includes('openai')).map(m=>m.id));
const {pricing:rates,metadata}=normalizeCrowLLM(pricing,status,'free');
const scores=new Map(metadata.map(m=>[m.id,m.metrics?.successRate??0]));
const free=rates.filter(p=>ids.has(p.id)&&[p.input,p.output,p.cacheRead,p.cacheWrite].every(v=>v===0))
  .sort((a,b)=>scores.get(b.id)-scores.get(a.id));
assert.ok(free.length,'No explicitly zero-priced chat model available; not sending inference');
const model=free[0].id;
console.log('Verified zero-rate model:',model);
// One small, non-streaming request: no tools, retries, or fallbacks.
const result=await request('/v1/chat/completions',{model,messages:[{role:'user',content:'Reply with exactly OK.'}],max_tokens:16,stream:false});
assert.ok(!result.error&&Array.isArray(result.choices)&&result.choices.length>0,'No successful completion');
assert.ok(result.choices[0].message?.content||result.choices[0].message?.reasoning_content,'Empty completion');
console.log('Live inference succeeded; usage:',JSON.stringify(result.usage??null));
