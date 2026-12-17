import type { ModelRecord, Catalog } from '../core/catalog.ts';
import type { Discovery } from '../core/discovery.ts';

export const PROVIDER = 'crowllm';
export type Host = 'pi' | 'omp';
export function projectModel(model: ModelRecord) {
  if (!model.selectable || !model.pricing || model.contextWindow === null || model.maxOutput === null) return null;
  return {
    id:model.id, provider:PROVIDER, name:model.name, api:'openai-completions' as const,
    contextWindow:model.contextWindow, maxTokens:model.maxOutput,
    input:model.vision === true ? ['text','image'] : ['text'],
    reasoning:model.reasoning === true,
    cost:{input:model.pricing.input,output:model.pricing.output,
      cacheRead:model.pricing.cacheRead,cacheWrite:model.pricing.cacheWrite},
  };
}
type Projected = NonNullable<ReturnType<typeof projectModel>>;
type ProviderPort = {
  registerProvider(id: string, config: Record<string,unknown>): void;
  unregisterProvider(id: string): void;
  on(event: string, handler: (...args: any[]) => unknown): unknown;
  registerCommand?(name: string, options: Record<string,unknown>): void;
};
export type RegistrationOptions = {
  baseUrl?: string;
  apiKey?: string;
  oauth?: Record<string,unknown>;
  strictNativeCost?: boolean;
  refresh?: (credential?: unknown) => Promise<Catalog>;
  streamSimple?: unknown;
  nativeApi?: string;
  staticCatalog?: boolean;
  project?: (catalog: Catalog) => Record<string,unknown>[];
};

export async function register(host: Host, api: ProviderPort, discovery: Discovery, options: RegistrationOptions = {}) {
  let closed = false;
  const models = options.project ?? ((c: Catalog): Projected[] => c.availability !== 'verified' ? [] :
    c.models.flatMap(m => {
      const p = projectModel(m);
      // Native hosts require numeric cache rates. Never silently coerce null to zero.
      if (!p || options.strictNativeCost && (p.cost.cacheRead === null || p.cost.cacheWrite === null)) return [];
      return [p];
    }));
  const refresh = async (credential?: unknown) => models(await (options.refresh?.(credential) ?? discovery.refresh()));
  const initial = await refresh();
  const config = (rows: Record<string,unknown>[]) => ({
    name:'CrowLLM', baseUrl:options.baseUrl ?? 'https://crowllm.com/v1',
    ...(options.apiKey ? {apiKey:options.apiKey} : options.oauth ? {} : {apiKey:'$CROWLLM_API_KEY'}),
    ...(options.oauth ? {oauth:options.oauth} : {}),
    api:options.nativeApi ?? 'openai-completions', models:rows,
    ...(options.streamSimple ? {streamSimple:options.streamSimple} : {}),
    ...(options.staticCatalog ? {} : host === 'pi' ? {refreshModels:refresh} : {fetchDynamicModels:refresh}),
  });
  api.registerProvider(PROVIDER,config(initial));
  const publish = (catalog: Catalog) => {
    if (closed) return;
    api.unregisterProvider(PROVIDER);
    api.registerProvider(PROVIDER,config(models(catalog)));
  };
  const close = async () => {
    if (closed) return;
    closed = true;
    api.unregisterProvider(PROVIDER);
    await discovery.close();
  };
  api.on('session_shutdown', close);
  return {close,publish};
}
