import test from 'node:test';
import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const {createStream, streamSimple} = await import(pathToFileURL(resolve('src/adapters/stream.ts')).href);

const model = {id:'vendor/model-v1', provider:'crowllm', api:'openai-completions', baseUrl:'https://gateway.invalid/v1',
  cost:{input:1, output:4, cacheRead:0.5, cacheWrite:0}};
const sse = chunks => new Response(chunks.join(''), {status:200, headers:{'content-type':'text/event-stream'}});
const chunk = (delta, finish_reason=null, extra={}) => `data: ${JSON.stringify({id:'resp-1', object:'chat.completion.chunk', choices:[{index:0, delta, finish_reason}], ...extra})}\n\n`;
const collect = async stream => { const events=[]; for await (const e of stream) events.push(e); return events; };
function stubFetch(handler) { const calls=[]; globalThis.fetch = async (url, init) => { calls.push({url, init, body:JSON.parse(init.body)}); return handler(); }; return calls; }

test('stream: text split across chunks incl. split UTF-8, usage and cost', async () => {
  const payload = chunk({role:'assistant', content:'caf'}) + chunk({content:'é-ok'}) + chunk({}, 'stop')
    + `data: ${JSON.stringify({id:'resp-1', choices:[], usage:{prompt_tokens:15, completion_tokens:2, total_tokens:17, prompt_tokens_details:{cached_tokens:10}}})}\n\n` + 'data: [DONE]\n\n';
  // Split the payload inside the two-byte é to prove decoder streaming.
  const bytes = new TextEncoder().encode(payload);
  const splitAt = bytes.indexOf(0xc3) + 1;
  stubFetch(() => new Response(new ReadableStream({start(c){ c.enqueue(bytes.slice(0,splitAt)); c.enqueue(bytes.slice(splitAt)); c.close(); }}), {status:200, headers:{'content-type':'text/event-stream'}}));
  const events = await collect(streamSimple(model, {messages:[{role:'user', content:'hello', timestamp:0}]}, {apiKey:'test-key'}));
  assert.deepEqual(events.map(e=>e.type), ['start','text_start','text_delta','text_delta','text_end','done']);
  const done = events.at(-1);
  assert.equal(done.reason, 'stop');
  assert.equal(done.message.content[0].text, 'café-ok');
  assert.equal(done.message.responseId, 'resp-1');
  assert.deepEqual([done.message.usage.input, done.message.usage.output, done.message.usage.cacheRead, done.message.usage.totalTokens], [5,2,10,17]);
  assert.equal(done.message.usage.cost.total, 5*1/1e6 + 2*4/1e6 + 10*0.5/1e6);
});

test('stream: request body carries exact model, converted messages, tools and auth', async () => {
  const calls = stubFetch(() => sse([chunk({content:'ok'}), chunk({}, 'stop'), 'data: [DONE]\n\n']));
  const context = {systemPrompt:'be terse', tools:[{name:'lookup', description:'find things', parameters:{type:'object', properties:{q:{type:'string'}}}}],
    messages:[{role:'user', content:'hi', timestamp:0},
      {role:'assistant', content:[{type:'text', text:'checking'}, {type:'toolCall', id:'call-1', name:'lookup', arguments:{q:'x'}}], api:'openai-completions', provider:'crowllm', model:model.id, usage:{}, stopReason:'toolUse', timestamp:0},
      {role:'toolResult', toolCallId:'call-1', toolName:'lookup', content:[{type:'text', text:'found'}], isError:false, timestamp:0}]};
  await collect(streamSimple(model, context, {apiKey:'test-key', temperature:0.2, maxTokens:64}));
  assert.equal(calls[0].url, 'https://gateway.invalid/v1/chat/completions');
  assert.equal(calls[0].init.headers.authorization, 'Bearer test-key');
  const body = calls[0].body;
  assert.equal(body.model, model.id);
  assert.equal(body.stream, true);
  assert.deepEqual(body.messages.map(m=>m.role), ['system','user','assistant','tool']);
  assert.equal(body.messages[2].tool_calls[0].function.arguments, '{"q":"x"}');
  assert.equal(body.messages[3].tool_call_id, 'call-1');
  assert.equal(body.tools[0].function.name, 'lookup');
  assert.equal(body.temperature, 0.2); assert.equal(body.max_tokens, 64);
});

test('stream: thinking and tool-call deltas assemble with toolUse stop', async () => {
  stubFetch(() => sse([
    chunk({reasoning_content:'think'}), chunk({reasoning_content:'ing'}),
    chunk({tool_calls:[{index:0, id:'call-9', function:{name:'lookup', arguments:'{"q":'}}]}),
    chunk({tool_calls:[{index:0, function:{arguments:'"y"}'}}]}),
    chunk({}, 'tool_calls'), 'data: [DONE]\n\n']));
  const events = await collect(streamSimple(model, {messages:[{role:'user', content:'go', timestamp:0}]}, {apiKey:'k'}));
  assert.deepEqual(events.map(e=>e.type), ['start','thinking_start','thinking_delta','thinking_delta','thinking_end','toolcall_start','toolcall_delta','toolcall_delta','toolcall_end','done']);
  const done = events.at(-1);
  assert.equal(done.reason, 'toolUse');
  assert.equal(done.message.content[0].thinking, 'thinking');
  assert.deepEqual(done.message.content[1], {type:'toolCall', id:'call-9', name:'lookup', arguments:{q:'y'}});
});

test('stream: HTTP error becomes an error event, never a silent success', async () => {
  stubFetch(() => new Response(JSON.stringify({error:{message:'nope'}}), {status:401, headers:{'content-type':'application/json'}}));
  const events = await collect(streamSimple(model, {messages:[]}, {apiKey:'bad'}));
  assert.deepEqual(events.map(e=>e.type), ['start','error']);
  assert.equal(events[1].error.stopReason, 'error');
  assert.match(events[1].error.errorMessage, /401/);
});

test('stream: createStream result() resolves with the ended message', async () => {
  const stream = createStream();
  const message = {role:'assistant', content:[]};
  stream.push({type:'start', partial:message});
  stream.end(message);
  assert.equal(await stream.result(), message);
  assert.deepEqual((await collect(stream)).map(e=>e.type), ['start']);
});

test('stream: malformed wire chunk becomes an error event', async () => {
  stubFetch(() => sse(['data: {"choices":{}}\n\n']));
  const events = await collect(streamSimple(model, {messages:[]}, {apiKey:'test-key'}));
  assert.deepEqual(events.map(e=>e.type), ['start','error']);
  assert.match(events[1].error.errorMessage, /Invalid chat-completions choices/);
});
