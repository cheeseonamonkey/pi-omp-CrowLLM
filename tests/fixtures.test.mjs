import test from 'node:test';
import assert from 'node:assert/strict';
import {A,FREE,input,roster,row,rate,deferred,json} from './support.mjs';
test('fixtures use distinct wire identities',()=>assert.notEqual(A,FREE));
test('fixtures are independent and mutable per test',()=>{const a=input(),b=input();a.pricing[0].input=999;assert.equal(b.pricing[0].input,1);});
test('fixtures distinguish empty authoritative response from failure',()=>{assert.deepEqual(roster(),{object:'list',success:true,data:[]});assert.notDeepEqual(roster(),{success:false,data:[]});});
test('fixtures preserve explicit zero vs unknown',()=>{assert.equal(rate(0,0).input,0);assert.equal(rate().cacheRead,null);});
test('deferred fixture settles only when explicitly released',async()=>{const d=deferred();let settled=false;d.promise.then(()=>{settled=true});await Promise.resolve();assert.equal(settled,false);d.resolve(row());assert.equal((await d.promise).id,A);});
test('HTTP fixture preserves status and body independently',async()=>{const r=json({success:false},403);assert.equal(r.status,403);assert.deepEqual(await r.json(),{success:false});});
