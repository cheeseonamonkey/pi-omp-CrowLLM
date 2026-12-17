import { isRecord, validId, type JsonRecord } from './catalog.ts';

export const BENCHMARK_URL = 'https://artificialanalysis.ai/api/v2/language/models/free';

export function normalizeBenchmarks(raw: unknown, aliases: Record<string,string> = {}): JsonRecord[] {
  if (!isRecord(raw) || !Array.isArray(raw.data) || typeof raw.intelligence_index_version !== 'number' ||
      !Number.isFinite(raw.intelligence_index_version)) throw Error('Invalid Artificial Analysis catalog');
  const version = 'v' + raw.intelligence_index_version;
  const rows: JsonRecord[] = [];
  for (const row of raw.data) {
    if (!isRecord(row) || !validId(row.slug) || !isRecord(row.evaluations)) continue;
    const evaluations = row.evaluations;
    const metrics = ['intelligence','coding','agentic','finance_and_accounting','strategy_and_ops',
      'legal','healthcare_and_medical','engineering','economics'];
    const benchmarks = metrics.flatMap(metric => {
      const value = evaluations['artificial_analysis_' + metric + '_index'];
      return typeof value === 'number' && Number.isFinite(value) ?
        [{source:'artificial-analysis',metric,value,...(metric==='intelligence'?{version}:{}),scale:'index'}] : [];
    });
    if (!benchmarks.length) continue;
    const slug = row.slug;
    // The upstream slug is not a wire alias. Only exact IDs or explicitly
    // supplied mappings are eligible; never strip revision or thinking suffixes.
    for (const id of new Set([slug,...Object.keys(aliases).filter(k => aliases[k] === slug && validId(k))])) {
      rows.push({id,benchmarks});
    }
  }
  return rows;
}

export function createBenchmarkSource(key: string, aliases: Record<string,string> = {}, request = globalThis.fetch) {
  return async (signal: AbortSignal) => {
    const rows: JsonRecord[] = [];
    let version: unknown;
    for (let page=1;page<=20;page++) {
      const response = await request(BENCHMARK_URL + '?page=' + page,
        {headers:{'x-api-key':key,accept:'application/json'},signal,redirect:'error'});
      if (!response.ok) { await response.body?.cancel(); throw Error('Benchmark discovery failed'); }
      // The free API is paginated; bound each page before parsing.
      const reader = response.body?.getReader();
      if (!reader) throw Error('Empty benchmark response');
      let size=0, text='';
      const decoder = new TextDecoder();
      try {
        for (;;) {
          const {done,value}=await reader.read();
          if (done) break;
          size+=value.byteLength;
          if(size>8*1024*1024) throw Error('Benchmark page too large');
          text+=decoder.decode(value,{stream:true});
        }
        text+=decoder.decode();
      } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
      const raw: unknown = JSON.parse(text);
      if (!isRecord(raw) || !isRecord(raw.pagination) ||
          typeof raw.pagination.has_more !== 'boolean') throw Error('Invalid benchmark pagination');
      if (page===1) version=raw.intelligence_index_version;
      else if (raw.intelligence_index_version!==version) throw Error('Benchmark version changed during refresh');
      rows.push(...normalizeBenchmarks(raw,aliases));
      if (!raw.pagination.has_more) return rows;
    }
    throw Error('Benchmark pagination limit exceeded');
  };
}
