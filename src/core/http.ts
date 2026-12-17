import { isRecord, validId, validateRoster, type JsonRecord } from './catalog.ts';

export type SourceName = 'roster' | 'pricing' | 'crowMetadata' | 'openrouter' | 'modelsDev' | 'benchmarks' | 'balance';
export type Source = (signal: AbortSignal) => Promise<unknown>;
type Options = {
  urls: Partial<Record<SourceName, string>>;
  credential?: string | (() => string | undefined);
  fetch?: typeof globalThis.fetch;
  maxBytes?: number;
  // Raw billing semantics belong to the provider, not the transport.
  normalizePricing?: (raw: unknown) => unknown;
};

const authority = new Set<SourceName>(['roster', 'pricing', 'crowMetadata', 'balance']);

export function normalizeOpenRouter(raw: unknown): JsonRecord[] {
  if (!isRecord(raw) || !Array.isArray(raw.data)) throw Error('Invalid OpenRouter catalog');
  return raw.data.filter(isRecord).filter(m => validId(m.id)).map(m => {
    const top = isRecord(m.top_provider) ? m.top_provider : {};
    const arch = isRecord(m.architecture) ? m.architecture : {};
    const params = Array.isArray(m.supported_parameters) ? m.supported_parameters : null;
    return {
      id: m.id, name: m.name, description: m.description, contextWindow: m.context_length,
      maxOutput: top.max_completion_tokens,
      vision: Array.isArray(arch.input_modalities) ? arch.input_modalities.includes('image') : null,
      tools: params ? params.includes('tools') : null,
      reasoning: params ? params.some(p => p === 'reasoning' || p === 'include_reasoning') : null,
      benchmarks: Array.isArray(m.benchmarks) ? m.benchmarks : [],
    };
  });
}

export function normalizeModelsDev(raw: unknown): JsonRecord[] {
  if (!isRecord(raw)) throw Error('Invalid Models.dev catalog');
  return Object.entries(raw).flatMap(([provider, data]) => {
    if (!isRecord(data) || !isRecord(data.models)) return [];
    return Object.entries(data.models).flatMap(([id, m]) => {
      if (!isRecord(m)) return [];
      const limit = isRecord(m.limit) ? m.limit : {};
      const modalities = isRecord(m.modalities) ? m.modalities : {};
      // An upstream identity is a namespace, never an inferred gateway alias.
      return [{id: id.includes('/') ? id : provider + '/' + id,
        name: m.name, contextWindow: limit.context, maxOutput: limit.output,
        tools: m.tool_call, reasoning: m.reasoning,
        vision: Array.isArray(modalities.input) ? modalities.input.includes('image') : null}];
    });
  });
}

export function createHttpSources(options: Options): Partial<Record<SourceName, Source>> {
  const request = options.fetch ?? globalThis.fetch;
  const maxBytes = options.maxBytes ?? 16 * 1024 * 1024;
  const sources: Partial<Record<SourceName, Source>> = {};
  for (const [key, url] of Object.entries(options.urls) as [SourceName, string][]) {
    if (!url) continue;
    sources[key] = async signal => {
      try {
        const headers: Record<string,string> = {accept: 'application/json'};
        if (authority.has(key)) {
          const credential = typeof options.credential === 'function' ? options.credential() : options.credential;
          if (credential) headers.authorization = 'Bearer ' + credential;
        }
        const res = await request(url, {headers, signal, redirect: 'error'});
        if (!res.ok || res.status === 304) {
          await res.body?.cancel();
          throw Error('HTTP ' + res.status);
        }
        if (Number(res.headers.get('content-length')) > maxBytes) {
          await res.body?.cancel();
          throw Error('Response too large');
        }
        if (!res.body) throw Error('Empty response');
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8', {fatal: true});
        let bytes = 0, text = '';
        try {
          for (;;) {
            const {value, done} = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > maxBytes) throw Error('Response too large');
            text += decoder.decode(value, {stream:true});
          }
          text += decoder.decode();
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
        const raw: unknown = JSON.parse(text);
        if (key === 'roster') { validateRoster(raw); return raw; }
        if (key === 'openrouter') return normalizeOpenRouter(raw);
        if (key === 'modelsDev') return normalizeModelsDev(raw);
        if (key === 'pricing') {
          if (!options.normalizePricing) throw Error('Unverified billing schema');
          return options.normalizePricing(raw);
        }
        return raw;
      } catch {
        // Never surface response text, credentials, or URLs with parameters.
        throw Error('CrowLLM ' + key + ' discovery failed');
      }
    };
  }
  return sources;
}
