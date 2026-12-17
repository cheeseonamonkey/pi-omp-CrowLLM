import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {A,B,row,roster,price,metadata} from '../support.mjs';

// Real-host runner. A version-specific launch description is deliberately required:
// flags, environment-based fixture injection and plugin entrypoint must be verified
// before a host is launched. No synthetic host can satisfy these assertions.
const config = process.env.CROWLLM_HOST_MATRIX;
const nativeMatrix = Object.fromEntries(['pi','omp'].map(host=>{
 const common=[host,'--no-extensions','-e','{EXTENSION}'];
 return [host,{verifiedOffline:process.env.CROWLLM_OFFLINE_NAMESPACE==='1',
   env:{PI_CODING_AGENT_DIR:'{HOME}/agent',PI_CONFIG_DIR:'{HOME}/config'},
   list:host==='pi'?[...common,'--list-models','crowllm']:[host,'models','find','crowllm','--no-extensions','-e','{EXTENSION}'],
   infer:[...common,'--no-session','--provider','crowllm','--model','{MODEL}','-p'],
   save:[...common,'--session-dir','{HOME}/sessions','--provider','crowllm','--model','{MODEL}','-p'],
   resume:[...common,'--session-dir','{HOME}/sessions','--continue','-p']}];
}));
const matrix = config ? JSON.parse(config) : nativeMatrix;
function run(spec,scenario,vars,env,stdin='') {
 const command=spec[scenario];assert.ok(Array.isArray(command)&&command.length,`missing host launch command for ${scenario}`);
 const expand=s=>s.replace(/\{([A-Z_]+)\}/g,(_,key)=>{assert.ok(key in vars,`unknown placeholder ${key}`);return vars[key];});
 const [exe,...args]=command.map(expand);
 return new Promise((resolve,reject)=>{
  const child=spawn(exe,args,{cwd:vars.HOME,env:{...env,...Object.fromEntries(Object.entries(spec.env??{}).map(([k,v])=>[k,expand(v)]))},stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';const timer=setTimeout(()=>{child.kill('SIGKILL');reject(Error(`${scenario} timed out`));},15000);
  child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.stdin.on('error',()=>{});child.stdin.end(stdin);
  child.once('error',e=>{clearTimeout(timer);reject(e)});child.once('close',code=>{clearTimeout(timer);resolve({code,stdout,stderr})});
 });
}
async function fixture(host,spec,fn){
 assert.ok(spec&&spec.verifiedOffline===true,'configure a real host launch matrix and confirm network isolation');
 const home=await mkdtemp(join(tmpdir(),'crowllm-host-'));let ids=[A,B],requests=[];
 const server=createServer(async(req,res)=>{
  const body=Buffer.concat(await Array.fromAsync(req)).toString();requests.push({method:req.method,path:req.url,body:body?JSON.parse(body):null,auth:req.headers.authorization});
  const send=data=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data));};
  switch(req.url){
   case '/v1/models':return send(roster(...ids.map(id=>row(id))));
   case '/test/pricing':return send(ids.map(id=>price(id,{cacheRead:0,cacheWrite:0})));
   case '/test/metadata':return send(ids.map(id=>metadata(id)));
   case '/test/openrouter':case '/test/modelsdev':return send({data:[]});
   case '/v1/chat/completions':{
    const model=JSON.parse(body).model;if(!ids.includes(model)){res.writeHead(404,{'content-type':'application/json'});return res.end(JSON.stringify({error:{code:'model_not_found'}}));}
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const [delta,finish_reason] of [[{role:'assistant',content:'fixture-ok'},null],[{},'stop']])res.write(`data: ${JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model,choices:[{index:0,delta,finish_reason}]})}\n\n`);
    res.write(`data: ${JSON.stringify({id:'fixture',object:'chat.completion.chunk',created:1,model,choices:[],usage:{prompt_tokens:5,completion_tokens:2,total_tokens:7}})}\n\n`);
    return res.end('data: [DONE]\n\n');
   }
   default:res.writeHead(404);res.end();
  }
 });
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${server.address().port}`;
 const extension=join(home,'crowllm-fixture.ts');
 const entry=resolve('src/adapters',host+'-entry.ts');
 const core=resolve('src/core/index.ts');
 await writeFile(extension,`import {createExtension} from ${JSON.stringify(entry)};
import {createHttpSources} from ${JSON.stringify(core)};
const base=${JSON.stringify(base)};
export default createExtension({credential:'offline-fixture',baseUrl:base+'/v1',cacheDirectory:${JSON.stringify(join(home,'cache'))},sources:createHttpSources({credential:'offline-fixture',urls:{roster:base+'/v1/models',pricing:base+'/test/pricing',crowMetadata:base+'/test/metadata'},normalizePricing:v=>v})});`);
 const vars={HOME:home,BASE:base,MODEL:A,OTHER:B,SESSION:join(home,'session.jsonl'),EXTENSION:extension};
 // Only minimal environment; never inherit account credentials or agent sessions.
 const env={PATH:process.env.PATH,HOME:home,XDG_CONFIG_HOME:join(home,'config'),XDG_CACHE_HOME:join(home,'cache'),TERM:'dumb',CROWLLM_API_KEY:'offline-fixture'};
 await mkdir(env.XDG_CONFIG_HOME,{recursive:true});
 try{await fn({exec:(scenario,stdin)=>run(spec,scenario,vars,env,stdin),removeA:()=>{ids=[B]},requests,posts:()=>requests.filter(r=>r.method==='POST')});}finally{server.closeAllConnections();await new Promise(r=>server.close(r));await rm(home,{recursive:true,force:true});}
}
const hosts = ['pi','omp'];
const requestedHost = process.env.CROWLLM_TEST_HOST;
if (requestedHost && !hosts.includes(requestedHost)) throw Error('Unknown CROWLLM_TEST_HOST');
for(const host of hosts.filter(h => !requestedHost || h === requestedHost)){
 test(`${host} functional: fresh native model list and removed model disappears`,{timeout:40000},()=>fixture(host,matrix[host],async f=>{
  const a=await f.exec('list');assert.equal(a.code,0,a.stderr);assert.ok(a.stdout.includes(A));assert.ok(a.stdout.includes(B));f.removeA();const b=await f.exec('list');assert.equal(b.code,0,b.stderr);assert.ok(!b.stdout.includes(A));assert.ok(b.stdout.includes(B));assert.equal(f.requests.filter(r=>r.path==='/v1/models').length,2);assert.equal(f.posts().length,0);
 }));
 test(`${host} functional: actual streamed request uses exact model and credential`,{timeout:40000},()=>fixture(host,matrix[host],async f=>{
  const r=await f.exec('infer','hello\n');assert.equal(r.code,0,r.stderr);assert.ok(r.stdout.includes('fixture-ok'));assert.equal(f.posts().length,1);assert.equal(f.posts()[0].body.model,A);assert.equal(f.posts()[0].auth,'Bearer offline-fixture');
 }));
 test(`${host} functional: resumed retired model never submits paid fallback`,{timeout:40000},()=>fixture(host,matrix[host],async f=>{
  const start=await f.exec('save','hello\n');assert.equal(start.code,0,start.stderr);assert.equal(f.posts().length,1);f.removeA();const resumed=await f.exec('resume','next\n');assert.equal(f.posts().length,1,`unexpected inference after removal: ${resumed.stdout}`);assert.match(resumed.stdout+resumed.stderr,/removed|unavailable|no longer|not available|retired/i);
 }));
}
