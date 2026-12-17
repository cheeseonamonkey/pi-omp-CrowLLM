import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';

// Dependencies first; continue through failures to report every phase.
const phases = [
  ['fixtures', 'fixtures.test.mjs'],
  ['catalog', 'catalog.test.mjs', 'validation.test.mjs'],
  ['http', 'http.test.mjs', 'sources.test.mjs'],
  ['cache', 'cache.test.mjs'],
  ['lifecycle', 'lifecycle.test.mjs'],
  ['adapters', 'adapters.test.mjs', 'runtime.test.mjs'],
  ['stream', 'stream.test.mjs'],
];
const arg = process.argv[2];
let failed = false;

function run(args) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  failed ||= result.status !== 0;
}

if (arg === '--syntax') {
  for (const root of ['src', 'tests', 'scripts']) {
    for (const file of readdirSync(root, { recursive: true })) {
      if (/\.(?:mjs|ts)$/.test(file)) run(['--check', root + '/' + file]);
    }
  }
} else {
  const chosen = phases.filter(([name]) => !arg || arg === name);
  if (!chosen.length) throw Error('Unknown phase: ' + arg);
  for (const [name, ...files] of chosen) {
    console.log('\n=== ' + name + ' ===');
    run(['--test', '--test-timeout=5000', ...files.map(f => 'tests/' + f)]);
  }
}
process.exitCode = failed ? 1 : 0;
