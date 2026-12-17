import { spawnSync } from 'node:child_process';
import {readdirSync} from 'node:fs';
// Dependencies first, composition later. Full run continues through RED phases.
const phases = [['fixtures','fixtures.test.mjs'],['catalog','catalog.test.mjs','validation.test.mjs'],['http','http.test.mjs'],['cache','cache.test.mjs'],['lifecycle','lifecycle.test.mjs'],['adapters','adapters.test.mjs']];
const arg=process.argv[2];
const files=[...readdirSync('tests').filter(f=>f.endsWith('.mjs')).map(f=>`tests/${f}`), 'functional/host.test.mjs','scripts/run-tests.mjs'];
let failed=false;
function run(args){const r=spawnSync(process.execPath,args,{stdio:'inherit',env:process.env});if(r.error)throw r.error;failed ||= r.status!==0;}
if(arg==='--syntax') for(const f of files)run(['--check',f]);
else {const chosen=phases.filter(([name])=>!arg||arg===name);if(!chosen.length)throw Error(`unknown phase ${arg}`);for(const [name,...paths] of chosen){console.log(`\n=== ${name} ===`);run(['--test','--test-timeout=5000',...paths.map(f=>`tests/${f}`)]);}}
process.exitCode=failed?1:0;
