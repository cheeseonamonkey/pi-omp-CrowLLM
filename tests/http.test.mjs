import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {A,row,roster,core} from './support.mjs';

// Real HTTP over loopback. Explicit injection permits testing without touching live accounts.
async function withServer(handler, run){
 const server=createServer(handler);server.listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${server.address().port}`;
 try{return await run(base)}finally{server.closeAllConnections();await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
}
const send=(res,body,status=200,headers={})=>{res.writeHead(status,{'content-type':'application/json',...headers});res.end(JSON.stringify(body));};
const setup=async(base,opts={})=>{const {createHttpSources}=await core();return createHttpSources({urls:{roster:`${base}/models`,openrouter:`${base}/openrouter`},credential:'synthetic-token-not-a-secret',fetch:globalThis.fetch,...opts});};
const signal=()=>new AbortController().signal;

test('HTTP functional: exact path, bearer credential and valid roster',async()=>{
 await withServer((req,res)=>{assert.equal(req.url,'/models');assert.equal(req.headers.authorization,'Bearer synthetic-token-not-a-secret');send(res,roster(row()));},async base=>{const s=await setup(base);assert.deepEqual(await s.roster(signal()),roster(row()));});
});
for(const status of [401,403,404,429,500,503]){
 test(`HTTP functional: ${status} is failure, never empty authoritative roster`,async()=>{
  await withServer((req,res)=>send(res,{success:false,data:[]},status),async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});
 });
}
test('HTTP functional: HTML interstitial with HTTP 200 rejected',async()=>{
 await withServer((req,res)=>{res.writeHead(200,{'content-type':'text/html'});res.end('<html>challenge</html>')},async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});
});
test('HTTP functional: truncated JSON rejected',async()=>{
 await withServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"data":[')},async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});
});
test('HTTP functional: CrowLLM bearer never sent to enrichment endpoint',async()=>{
 await withServer((req,res)=>{assert.equal(req.url,'/openrouter');assert.equal(req.headers.authorization,undefined);send(res,{data:[]});},async base=>{const s=await setup(base);await s.openrouter(signal());});
});
test('HTTP functional: cross-origin redirect cannot transfer credentials',async()=>{
 let forwarded=0;await withServer((req,res)=>{forwarded++;assert.equal(req.headers.authorization,undefined);send(res,roster(row()));},async other=>{
  await withServer((req,res)=>{res.writeHead(302,{location:`${other}/redirected`});res.end();},async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});
 });assert.equal(forwarded,0);
});
test('HTTP functional: error diagnostics redact bearer token',async()=>{
 await withServer((req,res)=>send(res,{error:'synthetic-token-not-a-secret'},403),async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()),e=>{assert.ok(!String(e.stack??e).includes('synthetic-token-not-a-secret'));return true;});});
});

for (const body of [{success:false,data:[]},{data:null},{data:[{id:1}]},{error:{message:'rate limited'},data:[]}]) {
 test(`HTTP 200 invalid envelope rejected: ${JSON.stringify(body)}`,async()=>{
  await withServer((req,res)=>send(res,body),async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});
 });
}
test('HTTP same-origin redirect rejected by authenticated catalog client',async()=>{
 let forwarded=0;await withServer((req,res)=>{if(req.url==='/models'){res.writeHead(307,{location:'/other'});res.end();}else{forwarded++;send(res,roster(row()));}},async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});assert.equal(forwarded,0);
});
test('HTTP explicit cancellation interrupts an open response', {timeout:2000},async()=>{
 const ctrl=new AbortController();let requestSeen;const seen=new Promise(r=>requestSeen=r);
 await withServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.write('{"data":');requestSeen();},async base=>{const s=await setup(base);const request=s.roster(ctrl.signal);const failure=assert.rejects(request);await seen;ctrl.abort();await failure;});
});
test('HTTP 304 without a prior valid representation is not empty success',async()=>{
 await withServer((req,res)=>{res.writeHead(304);res.end()},async base=>{const s=await setup(base);await assert.rejects(()=>s.roster(signal()));});
});
test('HTTP body limit applies even when content-length is absent',async()=>{
 await withServer((req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.write('{"data":');res.end(JSON.stringify([row(A,{extra:'x'.repeat(8192)})])+ '}');},async base=>{const s=await setup(base,{maxBytes:4096});await assert.rejects(()=>s.roster(signal()));});
});


test('HTTP credential resolver supports login, rotation and logout without leaking to enrichment',async()=>{
 let credential;
 const received=[];
 await withServer((req,res)=>{
  received.push([req.url,req.headers.authorization]);send(res,req.url==='/models'?roster(row()):{data:[]});
 },async base=>{
  const s=await setup(base,{credential:()=>credential});
  await s.roster(signal());
  credential='login-fixture';await s.roster(signal());await s.openrouter(signal());
  credential='rotated-fixture';await s.roster(signal());
  credential=undefined;await s.roster(signal());
 });
 assert.deepEqual(received,[['/models',undefined],['/models','Bearer login-fixture'],['/openrouter',undefined],['/models','Bearer rotated-fixture'],['/models',undefined]]);
});
