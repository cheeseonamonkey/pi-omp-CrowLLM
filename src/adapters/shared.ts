import type { ModelRecord, Catalog } from '../core/catalog.ts';
import type { Discovery } from '../core/discovery.ts';

export const PROVIDER = 'crowllm';
export type Host = 'pi' | 'omp';
// Both hosts default omitted custom-model fields to these values. Supplying the
// same defaults keeps every roster model selectable when gateway facts are absent.
export const DEFAULT_CONTEXT_WINDOW = 128000;
export const DEFAULT_MAX_OUTPUT = 16384;
export function projectModel(model: ModelRecord) {
  if (!model.selectable) return null;
  const contextWindow = model.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  const maxTokens = Math.min(model.maxOutput ?? DEFAULT_MAX_OUTPUT, contextWindow);
  const pricing = model.pricing;
  return {
    id:model.id, provider:PROVIDER, name:model.name, api:'openai-completions' as const,
    contextWindow, maxTokens,
    input:model.vision === true ? ['text','image'] : ['text'],
    reasoning:model.reasoning === true,
    cost:{input:pricing?.input ?? 0,output:pricing?.output ?? 0,
      cacheRead:pricing?.cacheRead ?? 0,cacheWrite:pricing?.cacheWrite ?? 0},
  };
}
type Projected = NonNullable<ReturnType<typeof projectModel>>;
type ProviderPort = {
  registerProvider(id: string, config: Record<string,unknown>): void;
  unregisterProvider(id: string): void;
  on(event: string, handler: (event?: unknown, context?: unknown) => unknown): unknown;
  registerCommand?(name: string, options: Record<string,unknown>): void;
};
export type RegistrationOptions = {
  baseUrl?: string;
  apiKey?: string;
  oauth?: Record<string,unknown>;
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
      return p ? [p] : [];
    }));
  const refresh = async (credential?: unknown) => models(await (options.refresh?.(credential) ?? discovery.refresh()));
  // Register from the current snapshot only: startup never waits on
  // discovery. The runtime kicks a background refresh and publish()
  // swaps the verified catalog in when it lands.
  const initial = models(discovery.snapshot());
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
