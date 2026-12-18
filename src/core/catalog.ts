import { isDeepStrictEqual } from 'node:util';

export type JsonRecord = Record<string, unknown>;
export type Price = {
  input: number; output: number; cacheRead: number | null; cacheWrite: number | null;
  currency: 'USD'; unit: 'million-tokens';
};
export type ModelRecord = {
  id: string; name: string; selectable: boolean; pricing: Price | null;
  priceStatus: 'verified' | 'unknown';
  contextWindow: number | null; maxOutput: number | null;
  tools: boolean | null; vision: boolean | null; reasoning: boolean | null;
  description: string | null; benchmarks: JsonRecord[]; metrics: JsonRecord | null;
  provenance: Record<string, string>; protocols: string[];
};
export type Catalog = { availability: 'verified' | 'unverified'; models: ModelRecord[] };
export type CatalogInput = {
  roster: unknown; pricing?: unknown; crowMetadata?: unknown;
  openrouter?: unknown; modelsDev?: unknown; benchmarks?: unknown; cached?: unknown; aliases?: unknown;
};

export const isRecord = (x: unknown): x is JsonRecord => !!x && typeof x === 'object' && !Array.isArray(x);
export const validId = (x: unknown): x is string =>
  typeof x === 'string' && !!x && x === x.trim() && !/[\x00-\x20\x7f-\x9f]/u.test(x);
const isRate = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const isLimit = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x > 0;
const isBool = (x: unknown): x is boolean => typeof x === 'boolean';
const isText = (x: unknown): x is string => typeof x === 'string' && !!x.trim() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(x);
const list = (value: unknown): JsonRecord[] => Array.isArray(value) ? value.filter(isRecord) : [];

export function validateRoster(value: unknown): JsonRecord[] {
  if (!isRecord(value) || value.success === false || value.error != null || !Array.isArray(value.data)) {
    throw new Error('Invalid CrowLLM model roster');
  }
  const byId = new Map<string, JsonRecord>();
  for (const item of value.data) {
    if (!isRecord(item) || !validId(item.id)) throw new Error('Invalid CrowLLM model identity');
    const prior = byId.get(item.id);
    if (prior && !isDeepStrictEqual(prior, item)) throw new Error('Conflicting CrowLLM model identity');
    byId.set(item.id, item);
  }
  return [...byId.values()];
}

// A conflicting duplicate is unavailable, not a last-write-wins price.
function indexRows(value: unknown): Map<string, JsonRecord> {
  const byId = new Map<string, JsonRecord>();
  const conflicts = new Set<string>();
  for (const item of list(value)) {
    if (!validId(item.id) || conflicts.has(item.id)) continue;
    const prior = byId.get(item.id);
    if (prior && !isDeepStrictEqual(prior, item)) {
      conflicts.add(item.id);
      byId.delete(item.id);
    } else byId.set(item.id, item);
  }
  return byId;
}

function parsePrice(value: JsonRecord | undefined): Price | null {
  if (!value || !isRate(value.input) || !isRate(value.output) ||
      value.currency !== 'USD' || value.unit !== 'million-tokens') return null;
  return {
    input: value.input, output: value.output,
    cacheRead: isRate(value.cacheRead) ? value.cacheRead : null,
    cacheWrite: isRate(value.cacheWrite) ? value.cacheWrite : null,
    currency: 'USD', unit: 'million-tokens',
  };
}

function verifiedAliases(value: unknown): Map<string, string> {
  const candidates = new Map<string, Set<string>>();
  for (const a of list(value)) {
    if (a.verified !== true || !validId(a.id) || !validId(a.upstreamId)) continue;
    if (!candidates.has(a.id)) candidates.set(a.id, new Set());
    candidates.get(a.id)!.add(a.upstreamId);
  }
  return new Map([...candidates].filter(([, ids]) => ids.size === 1).map(([id, ids]) => [id, [...ids][0]]));
}

function validBenchmarks(value: unknown): value is JsonRecord[] {
  return Array.isArray(value) && value.some(b => isRecord(b) && typeof b.value === 'number' && Number.isFinite(b.value));
}

const chatProtocols = new Set(['openai', 'openai-completions']);

export function buildCatalog(input: CatalogInput): Catalog {
  const rows = validateRoster(input.roster);
  const prices = indexRows(input.pricing);
  const aliases = verifiedAliases(input.aliases);
  const sources = [
    ['crowllm', indexRows(input.crowMetadata)],
    ['openrouter', indexRows(input.openrouter)],
    ['modelsdev', indexRows(input.modelsDev)],
    ['artificial-analysis', indexRows(input.benchmarks)],
    ['cache', indexRows(input.cached)],
  ] as const;
  const models = rows.map(row => {
    const id = row.id as string;
    const provenance: Record<string, string> = {};
    const candidates = sources.flatMap(([source, index]) => {
      const item = index.get(id) ?? (source !== 'crowllm' && aliases.has(id) ? index.get(aliases.get(id)!) : undefined);
      return item ? [[source, item] as const] : [];
    });
    function field<T>(key: string, valid: (x: unknown) => x is T): T | null {
      for (const [source, item] of candidates) {
        // A limit pair from a source with explicitly invalid context is unreliable.
        if (key === 'maxOutput' && item.contextWindow != null && !isLimit(item.contextWindow)) continue;
        const value = item[key];
        if (valid(value)) { provenance[key] = source; return structuredClone(value); }
      }
      return null;
    }
    const pricing = parsePrice(prices.get(id));
    if (pricing) provenance.pricing = 'crowllm';
    const contextWindow = field('contextWindow', isLimit);
    const maxOutput = field('maxOutput', isLimit);
    const protocols = Array.isArray(row.supported_endpoint_types) ?
      row.supported_endpoint_types.filter((x): x is string => typeof x === 'string') : [];
    return {
      id, name: field('name', isText) ?? id, pricing,
      priceStatus: pricing ? 'verified' as const : 'unknown' as const,
      contextWindow, maxOutput,
      tools: field('tools', isBool), vision: field('vision', isBool), reasoning: field('reasoning', isBool),
      description: field('description', isText),
      metrics: field('metrics', isRecord),
      benchmarks: (field('benchmarks', validBenchmarks) ?? []).filter(b =>
        isRecord(b) && typeof b.value === 'number' && Number.isFinite(b.value)),
      provenance, protocols,
      // Every chat-protocol roster model is exposed. Missing pricing/limits stay
      // null in the canonical record; host projection supplies safe defaults.
      selectable: protocols.some(p => chatProtocols.has(p)),
    };
  });
  return { availability: 'verified', models };
}

export function reconcile({reference, previous, current}: {
  reference: { provider: string; id: string }; previous?: ModelRecord; current: Catalog;
}) {
  if (reference.provider !== 'crowllm') return {action: 'ignore' as const};
  if (current.availability !== 'verified') return {action: 'block' as const, reason: 'unverified'};
  const model = current.models.find(m => m.id === reference.id);
  if (!model) return {action: 'block' as const, reason: 'removed'};
  if (!model.selectable) return {action: 'block' as const, reason: 'incomplete'};
  const notices: string[] = [];
  if (previous?.contextWindow != null && model.contextWindow != null && model.contextWindow < previous.contextWindow) {
    notices.push('context-shrunk');
  }
  if (previous?.pricing && model.pricing) {
    const keys = ['input', 'output', 'cacheRead', 'cacheWrite'] as const;
    const old = previous.pricing, next = model.pricing;
    const free = old.input === 0 && old.output === 0 && keys.every(k => old[k] === null || old[k] === 0);
    if (free && keys.some(k => (next[k] ?? 0) > 0)) return {action: 'confirm' as const, reason: 'free-to-paid', model, notices};
    if (keys.some(k => old[k] !== null && next[k] !== null && next[k]! > old[k]!)) notices.push('price-increased');
  }
  return {action: 'use' as const, model, notices};
}
