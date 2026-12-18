import { isRecord, validId, type JsonRecord } from './catalog.ts';

const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const record = (x: unknown): JsonRecord => isRecord(x) ? x : {};

// Wire IDs use "<base>:free" and "<base>-thinking" variants. Official fact keys
// are keyed by the base identity (case-insensitive), so a variant resolves to its
// base's limits. Only variants inherit; a base ID must match its key exactly.
const baseKey = (s: string): string => s.toLowerCase().replace(/:free$/, '').replace(/-thinking$/, '');

function indexFacts(facts: JsonRecord): Map<string, unknown> {
  const byBase = new Map<string, unknown>();
  for (const [key, value] of Object.entries(facts)) {
    const base = baseKey(key);
    if (!byBase.has(base)) byBase.set(base, value);
    else if (byBase.get(base) !== value) byBase.delete(base);
  }
  return byBase;
}

// Public CrowLLM/New API quota ratios, cross-checked against the model pages.
// Fixed-price requests and ambiguous group rates cannot be represented as token prices.
export function normalizeCrowLLM(raw: unknown, status: unknown, group?: string, roster?: unknown) {
  if (!isRecord(raw) || raw.success !== true || !Array.isArray(raw.data) ||
      !isRecord(status) || status.success !== true || !isRecord(status.data) ||
      !number(status.data.quota_per_unit) || status.data.quota_per_unit === 0 ||
      status.data.quota_display_type !== 'USD') throw Error('Unverified CrowLLM billing data');
  const unit = 1_000_000 / status.data.quota_per_unit;
  const groups = record(raw.group_ratio);
  const facts = record(raw.official_pricing);
  const factBases = indexFacts(facts);
  const pricing: JsonRecord[] = [], metadata: JsonRecord[] = [];
  const byId = new Map<string, {price?: JsonRecord; meta: JsonRecord}>();
  const factsFor = (id: string): JsonRecord => {
    if (Object.hasOwn(facts, id)) return record(record(facts[id]).facts);
    if (!id.endsWith(':free') && !id.endsWith('-thinking')) return {};
    const f = factBases.get(baseKey(id));
    return isRecord(f) ? record(record(f).facts) : {};
  };
  for (const row of raw.data) {
    if (!isRecord(row) || !validId(row.model_name)) continue;
    const id = row.model_name;
    const applicable = Array.isArray(row.enable_groups) ? row.enable_groups.filter(g => typeof g === 'string') : [];
    // A user may explicitly select their token's group. Otherwise accept only
    // uniform advertised ratios; unknown group discounts are not inferred.
    const ratios = group ? (applicable.includes(group) ? [groups[group]] : []) :
      applicable.filter(g => Object.hasOwn(groups,g)).map(g => groups[g]);
    const ratio = ratios[0];
    let price: JsonRecord | undefined;
    if (row.quota_type === 0 && number(ratio) && ratios.every(r => r === ratio) &&
        number(row.model_ratio) && number(row.completion_ratio)) {
      const input = row.model_ratio * unit * ratio;
      // new-api bills an omitted (or null) multiplier at its default:
      // cache_ratio=1.0 (cache read at input rate), create_cache_ratio=1.25.
      // Malformed optional values stay unknown instead of becoming invented rates.
      const multiplier = (value: unknown, fallback: number): number | null =>
        value == null ? fallback : number(value) ? value : null;
      const cacheRatio = multiplier(row.cache_ratio, 1.0);
      const createCacheRatio = multiplier(row.create_cache_ratio, 1.25);
      price = {id,input,output:input * row.completion_ratio,
        cacheRead:cacheRatio === null ? null : input * cacheRatio,
        cacheWrite:createCacheRatio === null ? null : input * createCacheRatio,
        currency:'USD',unit:'million-tokens'};
      pricing.push(price);
    }
    const f = factsFor(id);
    const meta = {id, name:id, contextWindow:f.context, maxOutput:f.output,
      tools:f.tool_call, reasoning:f.reasoning,
      vision:Array.isArray(f.input_modalities) ? f.input_modalities.includes('image') : null,
      metrics: {requests:row.request_count_24h,successRate:row.success_rate_24h,
        latencyMs:row.avg_latency_ms_24h,windowHours:row.measured_window_hours,updatedAt:row.last_updated}};
    metadata.push(meta);
    byId.set(id, {price, meta});
  }
  // Thinking variants without their own advertised row share the base token rate:
  // the API publishes sibling base/thinking pairs with identical ratios and omits
  // duplicate rows. Never synthesize prices for other suffixes (e.g. :free).
  if (Array.isArray(roster)) {
    for (const id of roster) {
      if (typeof id !== 'string' || !validId(id) || !id.endsWith('-thinking')) continue;
      if (byId.has(id)) continue;
      const base = byId.get(id.slice(0, -'-thinking'.length));
      if (!base?.price) continue;
      const price: JsonRecord = {...base.price, id};
      pricing.push(price);
      const meta: JsonRecord = {...base.meta, id, name:id, metrics:null};
      metadata.push(meta);
      byId.set(id, {price, meta});
    }
  }
  return {pricing,metadata};
}
