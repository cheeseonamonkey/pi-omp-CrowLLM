import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isRecord, type JsonRecord } from './catalog.ts';

export type CacheEntry = {schemaVersion: 1; rows: JsonRecord[]; fetchedAt: number; etag?: string};
const supported = new Set(['openrouter', 'modelsdev', 'benchmarks']);
const secretKey = /^(?:authorization|credential[s]?|api[_-]?key|access[_-]?token|refresh[_-]?token|secret|password)$/i;
function noSecrets(x: unknown): boolean {
  if (Array.isArray(x)) return x.every(noSecrets);
  if (isRecord(x)) return Object.entries(x).every(([k,v]) => !secretKey.test(k) && noSecrets(v));
  return true;
}
function validEntry(x: unknown): x is CacheEntry {
  return isRecord(x) && x.schemaVersion === 1 && Array.isArray(x.rows) && x.rows.every(isRecord) &&
    typeof x.fetchedAt === 'number' && Number.isFinite(x.fetchedAt) && x.fetchedAt >= 0 &&
    (x.etag === undefined || typeof x.etag === 'string') && noSecrets(x) &&
    Object.keys(x).every(k => ['schemaVersion','rows','fetchedAt','etag'].includes(k));
}

export function createCache({directory}: {directory: string; clock?: () => number}) {
  function path(source: string) {
    if (!supported.has(source)) throw Error('Unknown cache source');
    return join(directory, source + '.json');
  }
  async function read(source: string): Promise<CacheEntry | null> {
    const file = path(source);
    try {
      if ((await stat(file)).size > 32 * 1024 * 1024) return null;
      const value: unknown = JSON.parse(await readFile(file, 'utf8'));
      return validEntry(value) ? value : null;
    } catch { return null; }
  }
  async function write(source: string, entry: CacheEntry): Promise<void> {
    const file = path(source);
    if (!validEntry(entry)) throw Error('Invalid enrichment cache entry');
    await mkdir(directory, {recursive:true, mode:0o700});
    const lock = file + '.lock';
    let handle: Awaited<ReturnType<typeof open>>;
    const deadline = performance.now() + 3000;
    for (;;) {
      try { handle = await open(lock, 'wx', 0o600); break; }
      catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || performance.now() >= deadline) throw Error('Cache lock unavailable');
        await new Promise(r => setTimeout(r, 10));
      }
    }
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      const prior = await read(source);
      if (prior && prior.fetchedAt >= entry.fetchedAt) return;
      const output = await open(temp, 'wx', 0o600);
      try { await output.writeFile(JSON.stringify(entry)); await output.sync(); }
      finally { await output.close(); }
      await rename(temp,file);
    } finally {
      await rm(temp,{force:true});
      await handle.close();
      await rm(lock,{force:true});
    }
  }
  return {read,write};
}
