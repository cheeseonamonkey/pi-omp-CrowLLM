import { buildCatalog, type Catalog, type CatalogInput, isRecord } from './catalog.ts';
import type { CacheEntry } from './cache.ts';
import type { Source, SourceName } from './http.ts';

const optional = ['openrouter', 'modelsDev', 'benchmarks'] as const;
type OptionalName = typeof optional[number];
type CacheStore = {
  read(name: string): Promise<CacheEntry | null>;
  write(name: string, entry: CacheEntry): Promise<void>;
};
type Options = {
  sources: Partial<Record<SourceName, Source>>;
  timeoutMs?: number;
  clock?: () => number;
  cache?: Partial<Record<OptionalName, CacheEntry>>;
  cacheStore?: CacheStore;
  ttlMs?: number;
  onUpdate?: (catalog: Catalog) => void;
};

const empty = (): Catalog => ({availability:'unverified',models:[]});
const cacheKey = (name: OptionalName) => name.toLowerCase();

// Abort the wrapper even when an injected source ignores its signal.
function bounded(source: Source, parent: AbortSignal, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  return new Promise((resolve, reject) => {
    let settled = false;
    function finish(err: unknown, value?: unknown) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      parent.removeEventListener('abort', abort);
      if (err) { controller.abort(); reject(err); }
      else resolve(value);
    }
    const abort = () => finish(Error('Discovery cancelled'));
    const timer = setTimeout(() => finish(Error('Discovery timed out')), timeoutMs);
    parent.addEventListener('abort', abort, {once:true});
    if (parent.aborted) { abort(); return; }
    try { Promise.resolve(source(controller.signal)).then(v => finish(null,v), e => finish(e || Error('Source failed'))); }
    catch (e) { finish(e || Error('Source failed')); }
  });
}

export function createDiscovery(options: Options) {
  let current = empty();
  let closed = false;
  let generation = 0;
  let controller: AbortController | undefined;
  let active: Promise<Catalog> | undefined;
  const clock = options.clock ?? Date.now;
  const timeout = options.timeoutMs ?? 60_000;
  const ttl = options.ttlMs ?? 24 * 60 * 60 * 1000;
  const cache = {...options.cache};

  function refresh(): Promise<Catalog> {
    if (closed) return Promise.reject(Error('Discovery closed'));
    if (active) return active;
    controller?.abort();
    const signal = (controller = new AbortController()).signal;
    const epoch = ++generation;
    const alive = () => !closed && generation === epoch && !signal.aborted;
    let mandatory: CatalogInput | undefined;
    const enriched: Partial<Record<OptionalName, unknown>> = {};

    function publish(catalog: Catalog) {
      if (!alive()) return;
      current = catalog;
      // Observer exceptions must not roll back an already published catalog.
      try { options.onUpdate?.(structuredClone(current)); } catch { /* observer failure */ }
    }
    function republish() {
      if (mandatory && alive()) publish(buildCatalog({...mandatory,...enriched}));
    }
    const get = (name: SourceName) => {
      const source = options.sources[name];
      return source ? bounded(source,signal,timeout) : Promise.resolve(undefined);
    };
    async function enrich(name: OptionalName) {
      try {
        const previous = cache[name] ?? await options.cacheStore?.read(cacheKey(name));
        if (!alive()) return;
        if (previous?.schemaVersion === 1 && Array.isArray(previous.rows)) {
          enriched[name] = previous.rows;
          republish();
          const age = clock() - previous.fetchedAt;
          if (age >= 0 && age < (name === 'benchmarks' ? 7 * 24 * 60 * 60 * 1000 : ttl)) return;
        }
        const fetchedAt = clock();
        const result = await get(name);
        if (!alive() || !Array.isArray(result) || !result.every(isRecord)) return;
        enriched[name] = result;
        const entry: CacheEntry = {schemaVersion:1,rows:result,fetchedAt};
        cache[name] = entry;
        republish();
        await options.cacheStore?.write(cacheKey(name),entry);
      } catch { /* retain last known enrichment; never extend roster */ }
    }
    // Start mandatory and optional sources before waiting on any of them.
    const required = [get('roster'),get('pricing'),get('crowMetadata')];
    for (const name of optional) void enrich(name);
    const work = (async () => {
      const [r,p,m] = await Promise.allSettled(required);
      if (!alive()) return structuredClone(current);
      try {
        if (r.status !== 'fulfilled') throw Error('Roster unavailable');
        mandatory = {roster:r.value,pricing:p.status === 'fulfilled' ? p.value : [],
          crowMetadata:m.status === 'fulfilled' ? m.value : []};
        republish();
      } catch {
        mandatory = undefined;
        publish({availability:'unverified',models:current.models.map(m => ({...m,selectable:false,priceStatus:'unknown'}))});
      }
      return structuredClone(current);
    })();
    active = work;
    void work.finally(() => { if (active === work) active = undefined; });
    return work;
  }
  return {
    refresh,
    snapshot: () => structuredClone(current),
    close: async () => {
      if (closed) return;
      closed = true;
      generation++;
      controller?.abort();
      current = empty();
      await active?.catch(() => {});
    },
  };
}

export type Discovery = Pick<ReturnType<typeof createDiscovery>, 'refresh' | 'snapshot' | 'close'>;
