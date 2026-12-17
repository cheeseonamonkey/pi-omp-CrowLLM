import { isRecord, validId, type JsonRecord } from './catalog.ts';

const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const record = (x: unknown): JsonRecord => isRecord(x) ? x : {};

// Public CrowLLM/New API quota ratios, cross-checked against the model pages.
// Fixed-price requests and ambiguous group rates cannot be represented as token prices.
export function normalizeCrowLLM(raw: unknown, status: unknown, group?: string) {
  if (!isRecord(raw) || raw.success !== true || !Array.isArray(raw.data) ||
      !isRecord(status) || status.success !== true || !isRecord(status.data) ||
      !number(status.data.quota_per_unit) || status.data.quota_per_unit === 0 ||
      status.data.quota_display_type !== 'USD') throw Error('Unverified CrowLLM billing data');
  const unit = 1_000_000 / status.data.quota_per_unit;
  const groups = record(raw.group_ratio);
  const facts = record(raw.official_pricing);
  const pricing: JsonRecord[] = [], metadata: JsonRecord[] = [];
  for (const row of raw.data) {
    if (!isRecord(row) || !validId(row.model_name)) continue;
    const id = row.model_name;
    const applicable = Array.isArray(row.enable_groups) ? row.enable_groups.filter(g => typeof g === 'string') : [];
    // A user may explicitly select their token's group. Otherwise accept only
    // uniform advertised ratios; unknown group discounts are not inferred.
    const ratios = group ? (applicable.includes(group) ? [groups[group]] : []) :
      applicable.filter(g => Object.hasOwn(groups,g)).map(g => groups[g]);
    const ratio = ratios[0];
    if (row.quota_type === 0 && number(ratio) && ratios.every(r => r === ratio) &&
        number(row.model_ratio) && number(row.completion_ratio) &&
        (row.cache_ratio === undefined || number(row.cache_ratio)) &&
        (row.create_cache_ratio === undefined || number(row.create_cache_ratio))) {
      const input = row.model_ratio * unit * ratio;
      // Missing cache multipliers are unknown, except when the base rate is zero.
      pricing.push({id,input,output:input * row.completion_ratio,
        cacheRead:input === 0 ? 0 : number(row.cache_ratio) ? input * row.cache_ratio : null,
        cacheWrite:input === 0 ? 0 : number(row.create_cache_ratio) ? input * row.create_cache_ratio : null,
        currency:'USD',unit:'million-tokens'});
    }
    const f = record(record(facts[id]).facts);
    metadata.push({id, name:id, contextWindow:f.context, maxOutput:f.output,
      tools:f.tool_call, reasoning:f.reasoning,
      vision:Array.isArray(f.input_modalities) ? f.input_modalities.includes('image') : null,
      metrics: {requests:row.request_count_24h,successRate:row.success_rate_24h,
        latencyMs:row.avg_latency_ms_24h,windowHours:row.measured_window_hours,updatedAt:row.last_updated}});
  }
  return {pricing,metadata};
}
