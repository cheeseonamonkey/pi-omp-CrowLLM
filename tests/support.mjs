import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Synthetic examples: no credential, real model identifier, or live service dependency.
export const A = 'vendor/model-v1';
export const B = 'vendor/model-v2';
export const FREE = `${A}:free`;
export const row = (id = A, extra = {}) => ({ id, object: 'model', owned_by: 'vendor', supported_endpoint_types: ['openai'], ...extra });
export const roster = (...rows) => ({ object: 'list', success: true, data: rows });
export const rate = (input = 1, output = 4, extra = {}) => ({ input, output, cacheRead: null, cacheWrite: null, currency: 'USD', unit: 'million-tokens', ...extra });
export const metadata = (id = A, extra = {}) => ({ id, name: 'Example Model', contextWindow: 32768, maxOutput: 4096, tools: true, vision: false, reasoning: false, ...extra });
export const price = (id = A, extra = {}) => ({ id, ...rate(), ...extra });
export const input = (extra = {}) => ({ roster: roster(row()), pricing: [price()], crowMetadata: [metadata()], openrouter: [], modelsDev: [], cached: [], ...extra });
export const model = (catalog, id = A) => { const m = catalog.models.find(m => m.id === id); assert.ok(m, `missing ${id}`); return m; };
export const selected = catalog => catalog.models.filter(m => m.selectable).map(m => m.id).sort();
export const ref = (id = A) => ({ provider: 'crowllm', id });
export const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise, resolve, reject}; };
export const tick = () => new Promise(resolve => setImmediate(resolve));
export const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {status, headers: {'content-type':'application/json', ...headers}});
export const target = (env, fallback) => import(pathToFileURL(resolve(process.env[env] || fallback)).href).catch(error => { throw new Error(`TDD target ${env} not ready: ${error.message}`, {cause:error}); });
let corePromise;
export const core = () => corePromise ??= target('CROWLLM_CORE', 'src/core/index.ts');
export const build = async extra => (await core()).buildCatalog(input(extra));
